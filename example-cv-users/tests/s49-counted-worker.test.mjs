import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {request} from 'node:https';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {createS49Budget} from '../scripts/s49/budget.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';
import {createS49BootstrapRpc} from '../scripts/s49/native-wire.mjs';
import {verifyOwnerQualification} from '../scripts/s49/owner-isolation.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';

function wire(origin,path,{method='GET',headers={},body}={}){
  return new Promise((resolve,reject)=>{
    const req=request(origin+path,{method,headers,rejectUnauthorized:false,agent:false},async reply=>{
      try{
        const parts=[];
        for await(const part of reply)parts.push(part);
        resolve({status:reply.statusCode,headers:reply.headers,body:Buffer.concat(parts)});
      }catch(error){reject(error);}
    });
    req.once('error',reject);
    req.end(body);
  });
}

async function ownerHeaders(origin,email){
  const body=JSON.stringify({email,password:TEST_PASSWORD});
  const login=await wire(origin,'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json',
    'content-length':Buffer.byteLength(body)},body});
  assert.equal(login.status,200);
  const cookie=login.headers['set-cookie'].find(row=>row.startsWith('__Host-ecv-users-session')).split(';')[0];
  const head=await wire(origin,'/dashboard/files',{method:'HEAD',headers:{cookie}});
  assert.equal(head.status,200);
  const scope=head.headers[workspaceScopeHeader.toLowerCase()];
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,[workspaceScopeHeader]:scope};
}

test('serves the built Worker through the counted TLS listener and keeps cookies and asset credentials separate',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-gateway-'));
  const auth=await realAuthority();
  const budget=createS49Budget();
  const seen=[];
  let worker;
  try{
    worker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY,fromWorker:async req=>{
      const url=new URL(req.url);
      const label=url.pathname.split('/').at(-1);
      budget.http('auth',label==='jwks.json'?'jwks':label);
      return auth.fetch(req);
    }},budget,recordHttp:row=>seen.push(row),recordDispatched:()=>assert.fail('No upload ran')});
    const {origin}=worker;
    const headers=await ownerHeaders(origin,'user-a@example.invalid');
    const closed=await wire(origin,'/api/files',{headers});
    assert.equal(closed.status,503);
    const siteId=crypto.randomUUID();
    worker.bindAssets(input=>{
      assert.equal(input.headers.get('cookie'),null);
      assert.match(input.headers.get('authorization'),/^Bearer [\w.-]+$/);
      return Response.json({siteId,projectIds:[],references:{},revision:0,capabilities:{png:true,pdf:true},files:[]});
    });
    const catalog=await wire(origin,'/api/files',{headers});
    assert.equal(catalog.status,200);
    assert.equal(JSON.parse(catalog.body).siteId,siteId);
    assert.match(catalog.headers['cache-control'],/no-store/);
    const anonymous=await wire(origin,'/api/files');
    assert.equal(anonymous.status,401);
    assert.equal(budget.snapshot().routes['worker/file_catalog'],3);
    assert.equal(budget.snapshot().routes['worker/dashboard'],1);
    assert.equal(budget.snapshot().routes['worker/login'],1);
    assert.ok(budget.snapshot().routes['auth/user']>=3);
    assert.ok(seen.filter(row=>row.route==='file_catalog').every(row=>row.noStore));
  }finally{
    try{if(worker)assert.equal(await worker.close(),true);}
    finally{await rm(root,{recursive:true});}
  }
});


test('rehearses expired and revoked file requests through the built Worker and the counted RPC wire',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-qualification-'));
  let worker,rpcServer;
  t.after(async()=>{
    try{
      await Promise.all([
        worker?.close().then(closed=>assert.equal(closed,true)),
        rpcServer?.listening&&new Promise((resolve,reject)=>rpcServer.close(error=>error?reject(error):resolve())),
      ]);
    }finally{await rm(root,{recursive:true,force:true});}
  });
  const auth=await realAuthority();
  const budget=createS49Budget();
  const png={asset:randomUUID()};
  const sessions=new Map(),denials=new Map(),evidence=new Map();
  const snapshot={objects:1,files:1,operations:2,receipts:2,versions:1,audit:1,aliceRevision:1,bobRevision:0};
  const seen=[];
  worker=await openS49UsersWorker({root,budget,recordHttp:row=>seen.push(row),
    recordDispatched:()=>assert.fail('Qualification checks must not upload'),auth:{
      publishableKey:TEST_KEY,
      async fromWorker(req){
        const url=new URL(req.url);
        const login=url.pathname.endsWith('/token')&&url.search==='?grant_type=password';
        budget.http('auth',login?'password':url.pathname.endsWith('/user')?'user':'jwks',...(login?['passwordLogins']:[]));
        const opened=await auth.fetch(req);
        if(login&&opened.ok){
          const {access_token:token,user}=await opened.clone().json();
          const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
          sessions.set(user.id,{token,uid:user.id,sid:claims.session_id,siteId:randomUUID(),grantId:randomUUID()});
        }
        return opened;
      },
    }});

  const first=await ownerHeaders(worker.origin,'user-a@example.invalid');
  const second=await ownerHeaders(worker.origin,'user-b@example.invalid');
  const alice=sessions.get(auth.ids.A),bob=sessions.get(auth.ids.B);
  assert.notEqual(alice.sid,bob.sid);
  const avatarPath='/api/files/'+png.asset+'/content';
  const digest=createHash('sha256').update(fixturePng).digest('hex');
  worker.bindAssets(async input=>{
    const principal=auth.principal(input);
    assert.ok(principal);
    const identity=sessions.get(principal.id);
    assert.equal(input.headers.get('authorization'),'Bearer '+identity.token);
    const path=new URL(input.url).pathname;
    budget.http('postgrest','s49_file_authority');
    if(denials.has(principal.id)){
      if(path==='/api/files/reference'){
        const command=await input.json();
        assert.equal(command.slot,'avatar');
        assert.equal(command.expectedRevision,principal.id===alice.uid?1:0);
        assert.equal(command.assetId,principal.id===alice.uid?png.asset:null);
      }
      return Response.json({code:'42501'},{status:403});
    }
    assert.equal(principal.id,alice.uid);
    assert.equal(path,avatarPath);
    budget.http('postgrest','s49_file_ready');
    budget.http('postgrest','s49_file_read_lease');
    budget.http('storage','versioned_read','storageOwnerReadsAndVerifierReads');
    return new Response(fixturePng,{headers:{'content-type':'image/png','x-asset-sha256':digest}});
  });

  const socketPath=join(root,'qualification.sock');
  const deniedCommands=[];
  rpcServer=createServer(async(req,res)=>{
    const owner=[alice,bob].find(person=>req.headers.authorization==='Bearer '+person.token);
    assert.ok(owner&&denials.has(owner.uid));
    assert.equal(req.headers['content-profile'],'site_api');
    assert.ok(['/rpc/s49_file_authority','/rpc/s49_file_reference'].includes(req.url));
    const body=[];
    for await(const chunk of req)body.push(chunk);
    const args=JSON.parse(Buffer.concat(body).toString('utf8'));
    if(req.url==='/rpc/s49_file_reference')deniedCommands.push({uid:owner.uid,...args});
    res.writeHead(403,{'Content-Type':'application/json'});
    res.end(JSON.stringify({code:'42501'}));
  });
  rpcServer.listen(socketPath);
  await once(rpcServer,'listening');
  const direct=[];
  const rpc=createS49BootstrapRpc({socketPath,budget,observed:record=>direct.push(record)});
  budget.open(Date.now()+20*60_000);
  const before=budget.snapshot().used;
  await verifyOwnerQualification({
    stage:{png,ownerHeaders:first,bobHeaders:second,usersWorker:worker,qualification:{owners:[alice,bob]},
      budget,rpc,ownerTokens:[alice.token,bob.token]},
    sql(query){
      if(query.startsWith('UPDATE auth.sessions')){
        assert.ok(query.includes(bob.sid));
        denials.set(bob.uid,'session');
      }else{
        assert.match(query,/UPDATE site_private[.]business_session_grants/);
        assert.ok(query.includes(alice.grantId));
        denials.set(alice.uid,'grant');
      }
      return 't';
    },
    readOnly(query){
      if(query.includes("'sessionExpired'"))return JSON.stringify({sessionExpired:denials.get(bob.uid)==='session',
        grantActive:denials.get(bob.uid)!=='grant'});
      if(query.includes("'grantRevoked'"))return JSON.stringify({sessionActive:denials.get(alice.uid)!=='session',
        grantRevoked:denials.get(alice.uid)==='grant'});
      assert.match(query,/s49_file_receipts/);
      return JSON.stringify(snapshot);
    },
    saveEvidence:(name,value)=>evidence.set(name,value),
  });
  assert.equal(evidence.get('sessionExpiration').writes.workerStatus,403);
  assert.equal(evidence.get('grantRevocation').connectionReused,true);
  assert.equal(evidence.get('grantRevocation').mutations,0);
  assert.deepEqual(direct.map(call=>[call.rpc,call.status,call.code]),[
    ['s49_file_authority',403,'42501'],['s49_file_reference',403,'42501'],
    ['s49_file_authority',403,'42501'],['s49_file_reference',403,'42501'],
  ]);
  assert.deepEqual(deniedCommands.map(({uid,operation_key,desired,basis})=>[uid,operation_key,desired,basis]),[
    [bob.uid,evidence.get('sessionExpiration').writes.rpcKey,null,0],
    [alice.uid,evidence.get('grantRevocation').writes.rpcKey,png.asset,1],
  ]);
  const after=budget.snapshot().used;
  assert.equal(after.operationEntrances-before.operationEntrances,4);
  assert.equal(after.independentSqlObservations-before.independentSqlObservations,4);
  assert.equal(after.storageOwnerReadsAndVerifierReads-before.storageOwnerReadsAndVerifierReads,1);
  assert.ok(after.totalProtectedHttp-before.totalProtectedHttp<=28);
  assert.ok(seen.filter(row=>row.route.startsWith('file_')).every(row=>row.noStore));
});
