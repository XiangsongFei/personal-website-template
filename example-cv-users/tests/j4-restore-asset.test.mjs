import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {test} from 'node:test';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {filesPath} from '../lib/assets/contract.ts';
import {ASSET_BUCKET} from '../lib/business/asset-protocol.mjs';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {createJ4RestoreAssetService} from '../scripts/j4/restore-asset-service.mjs';
import {verifyGoTrueClaims} from '../scripts/s49/native-qualification.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {runtime} from './runtime.mjs';

const marker='J4_RESTORED_NATIVE_READ ';
const appOrigin='https://localhost:19441';

test('J4 Worker streams only the witnessed restored version over scoped native-shaped HTTP', {timeout:30000},async t=>{
  const run='j4-'+randomBytes(8).toString('hex');
  const root='/private/tmp/ecv-'+run+'-restore';
  mkdirSync(join(root,'pg/log'),{recursive:true,mode:0o700});
  const postgresLog=join(root,'pg/log/postgresql-01.json');
  const storageLog=join(root,'storage.log');
  for(const path of [postgresLog,storageLog])writeFileSync(path,'',{mode:0o600});
  t.after(()=>rmSync(root,{recursive:true}));
  const scope='e'.repeat(64);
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

  let adapter;
  const artifact=process.env.J3_REHEARSAL_DIST??'dist';
  const mf=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:new URL(issuer).origin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:appOrigin,
    USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PRIVATE_ASSETS_MODE:'candidate'},
    outboundService:upstream,serviceBindings:{USERS_PRIVATE_ASSETS:request=>adapter.handle(request)}},artifact);
  t.after(()=>mf.dispose());
  const dispatch=(path,options={})=>mf.dispatchFetch(appOrigin+path,{redirect:'manual',...options});
  async function signIn(email){
    const response=await dispatch('/api/account/login',{method:'POST',headers:{origin:appOrigin,'content-type':'application/json'},
      body:JSON.stringify({email,password:TEST_PASSWORD})});
    assert.equal(response.status,200);
    const cookie=response.headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
      .map(value=>value.split(';',1)[0]).join('; ');
    const workspace=await dispatch('/dashboard/editor',{method:'HEAD',headers:{cookie}});
    assert.equal(workspace.status,200);
    const token=seen.get(email);
    const {sub:uid,session_id:sid}=verifyGoTrueClaims(token,key.keys[0]);
    return {uid,sid,siteId:randomUUID(),headers:{cookie,[workspaceScopeHeader]:workspace.headers.get(workspaceScopeHeader)}};
  }
  const former=await signIn('user-a@example.invalid');
  const alice=await signIn('user-a@example.invalid');
  const bob=await signIn('user-b@example.invalid');
  assert.equal(former.uid,alice.uid);
  assert.notEqual(former.sid,alice.sid);

  // Larger than the usual loopback receive window. The fixture emits
  // the HTTP response witness on finish, so the client must drain first.
  const bytes=Buffer.alloc(4*1024*1024,0x41);
  const assetId=randomUUID(),version=randomUUID(),nativeVersion=randomUUID(),registry=randomUUID(),ticketId=randomUUID();
  const file={assetId,siteId:alice.siteId,objectVersion:version,nativeVersion,kind:'pdf-en',
    size:bytes.length,sha256:sha256(bytes),mime:'application/pdf'};
  const objectKey=alice.siteId+'/'+assetId+'/'+version+'.pdf';
  const path='/object/authenticated/'+ASSET_BUCKET+'/'+objectKey+'?versionId='+nativeVersion;
  const ticket={file,owner:{uid:alice.uid,sid:alice.sid,siteId:alice.siteId},ticketId,registry,objectKey,path};
  const window={witness:scope,tickets:[ticket],expiresAt:Math.floor(Date.now()/1000)+110};
  let reads=0,variant='correct';
  const traces=[],evidence=[],budget=[];
  const stalled=Promise.withResolvers();
  const server=createServer((request,response)=>{
    reads++;
    const principal=authority.principal(new Request('http://127.0.0.1:19443'+request.url,
      {headers:{authorization:request.headers.authorization}}));
    const trace=request.headers['sb-request-id'];
    if(principal?.id!==alice.uid||principal?.sid!==alice.sid||request.url!==path||request.method!=='GET'||
      request.headers['x-ecv-restore-ticket']!==ticketId||request.headers['cache-control']!=='no-store'||
      variant==='revoked'){
      response.writeHead(404).end();
      return;
    }
    traces.push(trace);
    if(variant==='stalled'){
      response.writeHead(200,{'content-type':file.mime,'content-length':file.size});
      response.write(bytes.subarray(0,8));
      stalled.resolve();
      return;
    }
    const row={trace,scope,bucket:ASSET_BUCKET,key:objectKey,version:nativeVersion,
      registry:variant==='wrong-witness'?randomUUID():registry,uid:alice.uid,sid:alice.sid,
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
  server.listen(19443,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  });
  adapter=createJ4RestoreAssetService({binding:{profile:'J4',run,targets:{restore:{root,ports:{storage:19443}}}},
    window,auth,publishableKey:TEST_KEY,storageLog,postgresLog,take:count=>budget.push(count),record:row=>evidence.push(row),
    assertListener(){assert.deepEqual(server.address(),{address:'127.0.0.1',family:'IPv4',port:19443});}});

  const api=filesPath+'/'+assetId+'/content';
  const get=actor=>dispatch(api,{headers:actor?.headers});
  for(const actor of [former,bob])assert.equal((await get(actor)).status,404);
  assert.equal((await get()).status,401);
  assert.equal(reads,0);
  assert.equal((await dispatch(filesPath+'/reference',{method:'POST',
    headers:{...alice.headers,origin:appOrigin,'content-type':'application/json'},
    body:JSON.stringify({requestId:randomUUID(),slot:'pdf-en',assetId:null,expectedRevision:0})})).status,404);
  assert.equal(reads,0);
  for(let i=0;i<2;i++){
    const result=await get(alice);
    assert.equal(result.status,200,i===0?'First original version':'Repeated original version');
    assert.equal(result.headers.get('cache-control'),'private, no-store');
    assert.equal(result.headers.get('content-type'),file.mime);
    assert.deepEqual(Buffer.from(await result.arrayBuffer()),bytes);
  }
  assert.equal(new Set(traces).size,2);
  assert.equal(evidence.length,2);
  assert.ok(evidence.every(row=>row.nativeVersion===nativeVersion&&row.sha256===file.sha256));
  assert.doesNotMatch(JSON.stringify(evidence),/x-ecv-restore-ticket|authorization|cookie/i);

  variant='revoked';
  assert.equal((await get(alice)).status,404);
  for(const issue of ['wrong-witness','wrong-bytes']){
    variant=issue;
    assert.equal((await get(alice)).status,503);
  }
  assert.equal(evidence.length,2);
  assert.equal(budget.filter(event=>event.nativeReads).length,5);
  variant='stalled';
  const pending=get(alice);
  await stalled.promise;
  assert.equal(adapter.pending(),1);
  adapter.close();
  assert.equal((await pending).status,503);
  assert.equal((await get(alice)).status,404);
  assert.equal(reads,6);
  assert.equal(adapter.pending(),0);
  assert.equal(evidence.length,2);
});
