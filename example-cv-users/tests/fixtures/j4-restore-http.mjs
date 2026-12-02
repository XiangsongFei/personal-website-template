import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,chmodSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {ASSET_BUCKET,assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {assetMime,filesPath} from '../../lib/assets/contract.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {issuer} from '../../scripts/j1-a/sql.mjs';
import {createJ4RestoreAssetService,j4RestoreAssetRoot} from '../../scripts/j4/restore-asset-service.mjs';
import {verifyGoTrueClaims} from '../../scripts/s49/native-qualification.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';

const marker='J4_RESTORED_NATIVE_READ ';
const origin='https://localhost:19441';
const actorRecord=({uid,sid,siteId,grantId})=>({uid,sid,siteId,grantId});
const socketClose=server=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
function json(response,status,value){
  response.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(value));
}

export async function j4RestoredHttpFixture({profiles,artifact,exposeBrowser=false}){
  const run='j4-'+randomBytes(8).toString('hex');
  const root=j4RestoreAssetRoot(run);
  mkdirSync(root,{mode:0o700});
  mkdirSync(join(root,'pg/log'),{recursive:true,mode:0o700});
  const postgresLog=join(root,'pg/log/postgresql-01.json');
  const storageLog=join(root,'storage.log');
  const socket=join(root,'rest.sock');
  for(const path of [postgresLog,storageLog])writeFileSync(path,'',{mode:0o600});
  const scope='e'.repeat(64),traces=[],evidence=[],budget=[],requests=[];
  const stalled=Promise.withResolvers();
  let adapter,mf,gateway,storage,rpc,variant='correct';

  async function close(){
    adapter?.close();
    const cleanup=[];
    if(gateway)cleanup.push(gateway.close().then(value=>assert.ok(value)));
    else if(mf)cleanup.push(mf.dispose());
    for(const server of [storage,rpc]){
      if(!server?.listening)continue;
      server.closeAllConnections();
      cleanup.push(socketClose(server));
    }
    await Promise.all(cleanup);
    assert.equal(adapter?.pending()??0,0);
    rmSync(root,{recursive:true});
  }

  try{
    const authority=await realAuthority();
    const key=await (await authority.fetch(issuer+'/.well-known/jwks.json',{headers:{apikey:TEST_KEY}})).json();
    const seen=new Map();
    async function upstream(request){
      const response=await authority.fetch(request);
      if(request.url.endsWith('/token?grant_type=password')&&response.status===200){
        const session=await response.clone().json();
        seen.set(session.user.email,session.access_token);
      }
      return response;
    }
    const auth={
      getClaims:async token=>({data:{claims:verifyGoTrueClaims(token,key.keys[0])}}),
      getUser:async token=>{
        const res=await authority.fetch(issuer+'/user',{headers:{apikey:TEST_KEY,authorization:'Bearer '+token}});
        return res.ok?{data:{user:await res.json()}}:{error:'denied'};
      },
    };
    mf=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
      USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:origin,
      USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSETS_MODE:'candidate'},
      outboundService:upstream,serviceBindings:{USERS_PRIVATE_ASSETS:request=>adapter.handle(request)}},artifact);
    const dispatch=(path,options={})=>mf.dispatchFetch(origin+path,{redirect:'manual',...options});

    async function signIn(email){
      const response=await dispatch('/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},
        body:JSON.stringify({email,password:TEST_PASSWORD})});
      assert.equal(response.status,200);
      const cookies=response.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'));
      const cookie=cookies.map(value=>value.split(';',1)[0]).join('; ');
      const page=await dispatch('/dashboard/editor',{method:'HEAD',headers:{cookie}});
      assert.equal(page.status,200);
      const token=seen.get(email);
      const {sub:uid,session_id:sid}=verifyGoTrueClaims(token,key.keys[0]);
      return {uid,sid,siteId:randomUUID(),grantId:randomUUID(),headers:{cookie,[workspaceScopeHeader]:page.headers.get(workspaceScopeHeader)}};
    }
    const former=await signIn('user-a@example.invalid');
    const alice=await signIn('user-a@example.invalid');
    const bob=await signIn('user-b@example.invalid');
    assert.equal(former.uid,alice.uid);
    assert.notEqual(former.sid,alice.sid);
    const owners=[alice,bob].map(actorRecord);
    const projectId=randomUUID();
    const entries=profiles.map(profile=>{
      const {kind,bytes}=profile;
      const mime=assetMime(kind);
      const file={assetId:randomUUID(),siteId:alice.siteId,objectVersion:randomUUID(),nativeVersion:randomUUID(),kind,
        size:bytes.length,sha256:sha256(bytes),mime};
      const objectKey=assetObjectKey({site_id:file.siteId,asset_id:file.assetId,object_version:file.objectVersion,mime_type:mime});
      const path='/object/authenticated/'+ASSET_BUCKET+'/'+objectKey+'?versionId='+file.nativeVersion;
      const ticket={file,owner:owners[0],ticketId:randomUUID(),registry:randomUUID(),objectKey,path};
      return {...profile,file,ticket,path,slot:kind==='image'?'project:'+projectId:kind};
    });
    const window={witness:scope,tickets:entries.map(entry=>entry.ticket),owners,expiresAt:Math.floor(Date.now()/1000)+110};
    const principal=(url,header)=>authority.principal(new Request(url,{headers:{authorization:header}}));
    rpc=createServer((request,response)=>{
      requests.push({layer:'rpc',method:request.method,path:request.url});
      const who=principal('http://127.0.0.1',request.headers.authorization);
      const owner=owners.find(actor=>actor.uid===who?.id&&actor.sid===who.sid);
      if(request.method!=='POST'||request.url!=='/rpc/j4_restored_catalog'||request.headers['content-profile']!=='site_api'||
        !owner||variant==='revoked')return json(response,403,{code:'42501'});
      const own=owner.uid===alice.uid;
      const catalog={
        siteId:owner.siteId,revision:own?3:0,projectIds:own&&entries.some(entry=>entry.kind==='image')?[projectId]:[],
        files:own?entries.map(({file,name})=>({id:file.assetId,name,state:'ready',kind:file.kind,size:file.size,sha256:file.sha256})):[],
        capabilities:{png:false,pdf:false,reference:false},
        references:own?Object.fromEntries(entries.map(entry=>[entry.slot,entry.file.assetId])):{},
      };
      json(response,200,{authority:variant==='wrong-catalog'?{...owner,grantId:randomUUID()}:owner,catalog});
    });
    rpc.listen(socket);
    await once(rpc,'listening');
    chmodSync(socket,0o600);
    storage=createServer((request,response)=>{
      requests.push({layer:'storage',method:request.method,path:request.url});
      const who=principal('http://127.0.0.1:19443'+request.url,request.headers.authorization);
      const trace=request.headers['sb-request-id'];
      const entry=entries.find(entry=>entry.path===request.url);
      if(who?.id!==alice.uid||who.sid!==alice.sid||!entry||request.method!=='GET'||
        request.headers['x-ecv-restore-ticket']!==entry.ticket.ticketId||request.headers['cache-control']!=='no-store'||
        variant==='revoked'){
        response.writeHead(404).end();
        return;
      }
      traces.push(trace);
      const {file,bytes,ticket,path}=entry;
      if(variant==='stalled'){
        response.writeHead(200,{'content-type':file.mime,'content-length':file.size});
        response.write(bytes.subarray(0,8));
        stalled.resolve();
        return;
      }
      const row={trace,scope,bucket:ASSET_BUCKET,key:ticket.objectKey,version:file.nativeVersion,
        registry:variant==='wrong-witness'?randomUUID():ticket.registry,uid:alice.uid,sid:alice.sid,
        sessionUser:'supabase_storage_admin',effectiveRole:'authenticated'};
      appendFileSync(postgresLog,JSON.stringify({error_severity:'LOG',user:'supabase_storage_admin',
        dbname:'ecv_s49_r02',message:marker+JSON.stringify(row)})+'\n',{mode:0o600});
      response.once('finish',()=>{
        appendFileSync(storageLog,JSON.stringify({type:'request',sbReqId:trace,tenantId:run,operation:'storage.object.get_authenticated',
          req:{method:'GET',url:path},res:{statusCode:200},role:'authenticated',owner:alice.uid,reqId:trace})+'\n',{mode:0o600});
      });
      const payload=variant==='wrong-bytes'?Buffer.alloc(bytes.length,0x42):bytes;
      response.writeHead(200,{'content-type':file.mime,'content-length':file.size,'cache-control':'private, no-store'});
      void pipeline(Readable.from([payload]),response).catch(()=>{});
    });
    storage.listen(19443,'127.0.0.1');
    await once(storage,'listening');
    adapter=createJ4RestoreAssetService({binding:{profile:'J4',run,targets:{restore:{root,ports:{storage:19443}}}},
      window,auth,publishableKey:TEST_KEY,storageLog,postgresLog,take:count=>budget.push(count),record:row=>evidence.push(row),
      assertListener(){assert.deepEqual(storage.address(),{address:'127.0.0.1',family:'IPv4',port:19443});}});
    if(exposeBrowser){
      gateway=await openS49UsersWorker({root,listenPort:19441,auth:{publishableKey:TEST_KEY},
        budget:{http(layer,label){budget.push({layer,label});}},recordHttp(event){requests.push(event);},recordDispatched(){},
        makeRuntime:()=>mf,dispatch({url,method},send){
          if(url.pathname.startsWith('/_next/static/'))requests.push({layer:'worker-static',method});
          return send();
        }});
    }
    return {origin,root,dispatch,entries,alice,bob,former,traces,evidence,budget,requests,stalled:stalled.promise,
      catalog:actor=>dispatch(filesPath,{headers:actor?.headers}),
      content:(id,actor)=>dispatch(filesPath+'/'+id+'/content',{headers:actor?.headers}),
      setVariant(value){variant=value;},closeAdmission:()=>adapter.close(),pending:()=>adapter.pending(),close};
  }catch(error){
    await close();
    throw error;
  }
}
