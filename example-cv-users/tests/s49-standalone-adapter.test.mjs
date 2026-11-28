// Synthetic rehearsal of the assembled adapter. Actual loopback and Unix
// HTTP connections exercise the wire and evidence readers. Neither backend
// stands in as evidence for the authorized native acceptance run.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {appendFile,chmod,mkdtemp,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createStandaloneAssetAdapter} from '../lib/assets/standalone-adapter.node.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';

const bucket='users-site-assets-private';
const ownerSite=()=>({uid:randomUUID(),sid:randomUUID(),siteId:randomUUID(),grantId:randomUUID()});
const bytes=async req=>{
  const data=[];
  for await(const part of req)data.push(part);
  return Buffer.concat(data);
};

test('assembled standalone adapter completes a synthetic PNG lifecycle and reconciles a lost seal response',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-wire-'));
  const socketPath=join(root,'rpc.sock'), postgresLog=join(root,'postgres.json'), storageLog=join(root,'storage.json');
  const owner=ownerSite(), bob=ownerSite(), worker=ownerSite();
  const ownerToken='synthetic.owner.token', bobToken='synthetic.bob.token', workerToken='synthetic.worker.token';
  const traces=new Map(), calls=[], preflight=[];
  let staged, committed, ready, receipt, creates=0, reads=0;
  const objectKey=()=>[owner.siteId,staged.id,staged.objectVersion+'.png'].join('/');
  const lease=(trace,operation,actor)=>{
    const id=randomUUID();
    traces.set(trace,{operation,actor,id});
    return {id,uid:actor.uid,sid:actor.sid,role:'authenticated',traceId:trace,objectKey:objectKey(),
      ...(operation==='create'?{}:{nativeVersion:committed.version})};
  };

  const rpc=createServer(async(req,res)=>{
    const actor=req.headers.authorization==='Bearer '+ownerToken?owner:
      req.headers.authorization==='Bearer '+bobToken?bob:null;
    const input=JSON.parse((await bytes(req)).toString('utf8'));
    const send=(value,status=200)=>{
      res.writeHead(status,{'content-type':'application/json'});
      res.end(JSON.stringify(value));
    };
    if(!actor)return send({code:'42501'},403);
    if(req.url==='/rpc/s49_file_authority')return send(actor);
    if(req.url==='/rpc/s49_file_catalog')return send({siteId:actor.siteId,projectIds:[],references:{},revision:0,capabilities:{png:true,pdf:true},
      files:actor===owner&&ready?[ready]:[]});
    if(req.url==='/rpc/s49_file_operation')return send(actor===owner&&input.operation_key===staged?.requestId?
      receipt??{requestId:staged.requestId,state:'pending',assetId:staged.id}:{requestId:input.operation_key,state:'unknown'});
    if(actor!==owner)return send({code:'PT404'},404);
    if(req.url==='/rpc/s49_prepare_upload'){
      if(staged)return send({receipt});
      staged={requestId:input.operation_key,id:randomUUID(),objectVersion:randomUUID(),permitId:randomUUID(),
        claimKey:randomUUID(),authorizeVerifyKey:randomUUID(),siteId:owner.siteId,kind:input.kind_arg,
        size:input.size_arg,sha256:input.digest_arg,name:input.display_arg};
      return send({claim:staged});
    }
    if(req.url==='/rpc/s49_claim_upload'){
      assert.equal(input.permit_key,staged.permitId);
      assert.equal(input.operation_key,staged.claimKey);
      return send(lease(input.trace_key,'create',worker));
    }
    if(!ready)return send({code:'PT404'},404);
    if(req.url==='/rpc/s49_file_ready')return send(ready);
    if(req.url==='/rpc/s49_file_read_lease')return send(lease(input.trace_key,'read',owner));
    return send({code:'42501'},403);
  });
  const storage=createServer(async(req,res)=>{
    const trace=req.headers['sb-request-id'], current=traces.get(trace);
    const isCreate=req.method==='POST';
    const token=current?.actor===worker?workerToken:ownerToken;
    if(!current||req.headers.authorization!=='Bearer '+token||isCreate!==(current.operation==='create')){
      res.writeHead(403);res.end();return;
    }
    const path='/object/'+(isCreate?'':'authenticated/')+bucket+'/'+objectKey();
    assert.equal(req.url,path+(isCreate?'':'?versionId='+committed.version));
    const body=isCreate?await bytes(req):committed.bytes;
    if(isCreate){
      assert.equal(req.headers['x-upsert'],'false');
      assert.equal(committed,undefined);
      committed={bytes:body,version:randomUUID(),ownerUid:worker.uid,xmin:'632',committedXid:'632'};
      creates++;
    }else reads++;
    const row={trace,action:current.operation,key:objectKey(),bucket,version:isCreate?null:committed.version,
      uid:current.actor.uid,sid:current.actor.sid,sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',
      xid:isCreate?committed.committedXid:null};
    await appendFile(postgresLog,JSON.stringify({error_severity:'LOG',user:'supabase_storage_admin',dbname:'ecv_s49_r01',
      message:'S49_NATIVE_SCOPE '+JSON.stringify(row)})+'\n');
    const status=isCreate?201:200;
    await appendFile(storageLog,JSON.stringify({type:'request',tenantId:'s49-wire',sbReqId:trace,reqId:randomUUID(),
      req:{method:req.method,url:req.url},res:{statusCode:status},role:'authenticated',owner:current.actor.uid,
      operation:isCreate?'storage.object.upload':'storage.object.get_authenticated'})+'\n');
    res.writeHead(status,{'content-type':'image/png','content-length':body.length});
    res.end(body);
  });

  rpc.listen(socketPath); storage.listen(0,'127.0.0.1');
  await Promise.all([once(rpc,'listening'),once(storage,'listening')]);
  t.after(async()=>{
    await Promise.all([rpc,storage].map(server=>new Promise(resolve=>server.close(resolve))));
    await rm(root,{recursive:true,force:true});
  });
  await chmod(socketPath,0o600);
  const storageOrigin='http://127.0.0.1:'+storage.address().port;
  const adapter=createStandaloneAssetAdapter({
    socketPath,storageOrigin,publishableKey:'sb_publishable_S49_SYNTHETIC',tenant:'s49-wire',storageLog,postgresLog,
    worker:{uid:worker.uid,sid:worker.sid,withCredential:fn=>fn(workerToken)},
    admitPostgrestRequest:name=>calls.push(name),
    sendStorageRequest:(url,options)=>fetch(url,options),
    beforeNativeCreate({actor,asset,lease:claimed}){
      assert.equal(creates,0);
      assert.deepEqual(actor,owner);
      assert.equal(asset.requestId,staged.requestId);
      assert.equal(asset.sha256,staged.sha256);
      assert.equal(claimed.objectKey,objectKey());
      assert.equal(claimed.uid,worker.uid);
      assert.equal(claimed.withCredential,undefined);
      preflight.push(claimed.traceId);
    },
    readOnlyQuery(sql,args){
      assert.match(sql,/pg_xact_status/);
      assert.deepEqual(args,[bucket,objectKey(),[committed.committedXid]]);
      return [committed];
    },
    executeVerifier(sql,args){
      if(sql.includes('s49_authorize_verify')){
        assert.deepEqual(args.slice(0,2),[staged.permitId,staged.authorizeVerifyKey]);
        assert.equal(args[3],committed.version);
        assert.equal(args[4],committed.committedXid);
        return [{result:lease(args[5],'verify',worker)}];
      }
      assert.match(sql,/s49_seal_verified_file/);
      assert.equal(args[2],[...traces].find(([,entry])=>entry.operation==='verify')[0]);
      assert.equal(args[3],committed.version);
      assert.equal(args[5],staged.sha256);
      ready={...staged,state:'ready',nativeVersion:committed.version};
      receipt={requestId:args[1],assetId:staged.id,state:'ready'};
      throw Error('synthetic response lost after seal');
    },
  });
  const request=(path,token,options={})=>adapter(new Request('https://users.assets.example.invalid/api/files'+path,
    {...options,headers:{Authorization:'Bearer '+token,...options.headers}}));
  const requestId=randomUUID();
  const options={method:'POST',body:fixturePng,headers:{
    'content-type':'image/png','x-asset-kind':'avatar','x-asset-name':'portrait.png','x-request-id':requestId,
  }};
  const upload=await request('/upload',ownerToken,options);
  assert.equal(upload.status,503);
  assert.deepEqual(await upload.json(),{requestId,state:'unknown'});
  assert.equal(creates,1);
  assert.deepEqual(await (await request('/operations/'+requestId,ownerToken)).json(),receipt);
  const body=await request('/'+staged.id+'/content',ownerToken);
  assert.equal(body.status,200);
  assert.deepEqual(Buffer.from(await body.arrayBuffer()),fixturePng);
  assert.equal((await request('/'+staged.id+'/content',bobToken)).status,404);
  assert.equal((await (await request('/operations/'+requestId,bobToken)).json()).state,'unknown');
  assert.equal((await request('/upload',ownerToken,options)).status,200);
  assert.equal(creates,1);
  assert.equal(reads,2);
  assert.equal(calls.filter(name=>name==='s49_claim_upload').length,1);
  assert.equal(preflight.length,1);
});
