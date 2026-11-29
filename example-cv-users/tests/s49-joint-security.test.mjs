import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {verifyJointSecurity} from '../scripts/s49/joint-preview-security.mjs';
import {createS49TextWire} from '../scripts/s49/native-wire.mjs';
import {openS49UsersWorker} from '../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY} from './auth-fixture.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
import {ownerHeaders,wire} from './fixtures/s49-worker-wire.mjs';

// This test runs in its own Node test process. Configure the formal ledger
// profile before loading it so attempted Project saves count in both ledgers.
process.env.S49_ACCEPTANCE_RUN='r08';
const {createS49Budget,planS49JointHttp}=await import('../scripts/s49/budget.mjs');

test('the joint security tail fits the r08 HTTP budget on the counted Worker and RPC wires',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'s49-joint-security-'));
  let worker,rpc;
  t.after(async()=>{
    try{
      await Promise.all([worker?.close().then(closed=>assert.equal(closed,true)),
        rpc?.listening&&new Promise((resolve,reject)=>rpc.close(error=>error?reject(error):resolve()))]);
    }finally{await rm(root,{recursive:true,force:true});}
  });

  const budget=createS49Budget();
  const auth=await realAuthority();
  const owners=new Map(),denials=new Map(),evidence=new Map();
  const http=[],writes=[],native=[];
  const png={asset:randomUUID()},runId=randomUUID();
  const stockContent=createHash('sha256').update(fixturePng).digest('hex');
  const snapshot=[2,2,2,3,2,2,2,0,0];
  const deadline='2040-01-02 03:04:05.000000+00',aged='2026-11-29 00:00:00.000000+00';
  let emergency=false;
  const forbidden={code:'42501'};
  const socketPath=join(root,'joint.sock');
  const authorizeTextRpc=createS49TextWire({socketPath,budget,observed:entry=>native.push(entry),
    onWrite({input}){return result=>writes.push({actor:input.siteId,status:result.status,request:input.requestId});}});

  rpc=createServer(async(req,res)=>{
    try{
      assert.equal(req.url,'/rpc/s49_private_text');
      assert.equal(req.headers['content-profile'],'site_api');
      const owner=[...owners.values()].find(entry=>req.headers.authorization==='Bearer '+entry.token);
      assert.ok(owner);
      const parts=[];
      for await(const chunk of req)parts.push(chunk);
      const {command,args}=JSON.parse(Buffer.concat(parts).toString('utf8'));
      const send=(status,body)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(body));
      if(emergency||denials.has(owner.uid)||args.target&&args.target!==owner.siteId)return send(403,forbidden);
      if(command==='get_my_site')return send(200,{schema_version:1,site:{id:owner.siteId}});
      assert.equal(command,'read_my_resume_text');
      assert.equal(args.section_key,'projects');
      return send(200,{siteId:owner.siteId,revision:owner.uid===auth.ids.A?2:0,section:'projects',content:{entries:[]}});
    }catch(error){
      t.diagnostic(error.message);
      res.writeHead(500,{'content-type':'application/json'}).end('{}');
    }
  });
  rpc.listen(socketPath);
  await once(rpc,'listening');

  worker=await openS49UsersWorker({root,budget,authorizeTextRpc,recordHttp:entry=>http.push(entry),
    recordDispatched:()=>assert.fail('The security tail must not upload'),auth:{
      publishableKey:TEST_KEY,
      async fromWorker(req){
        const url=new URL(req.url);
        const password=url.search==='?grant_type=password';
        const route=password?'password':url.pathname.split('/').at(-1).replace('jwks.json','jwks');
        budget.http('auth',route,...(password?['passwordLogins']:[]));
        const response=await auth.fetch(req);
        if(password&&response.ok){
          const {access_token:token,user:{id:uid}}=await response.clone().json();
          const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
          owners.set(uid,{token,uid,sid:claims.session_id,siteId:randomUUID(),grantId:randomUUID()});
        }
        return response;
      },
    }});
  const {origin}=worker;
  const aliceHeaders=await ownerHeaders(origin,'user-a@example.invalid');
  const bobHeaders=await ownerHeaders(origin,'user-b@example.invalid');
  const alice=owners.get(auth.ids.A),bob=owners.get(auth.ids.B);
  worker.bindAssets(input=>{
    const principal=auth.principal(input);
    assert.ok(principal);
    const owner=owners.get(principal.id);
    const path=new URL(input.url).pathname;
    const catalog=path==='/api/files';
    budget.http('postgrest',catalog?'s49_catalog_context':'s49_content_context');
    if(emergency||denials.has(owner.uid))return Response.json(forbidden,{status:403});
    if(catalog)return Response.json({siteId:owner.siteId,projectIds:[],references:{},revision:0,
      capabilities:{png:true,pdf:true},files:[]});
    assert.equal(path,'/api/files/'+png.asset+'/content');
    if(owner.uid!==alice.uid)return Response.json({code:'PT404'},{status:404});
    budget.http('storage','versioned_read','storageOwnerReadsAndVerifierReads');
    budget.http('postgrest','s49_file_authority');
    return new Response(fixturePng,{headers:{'content-type':'image/png','x-asset-sha256':stockContent}});
  });

  // Use the real Worker logout and catalog requests. DOM observations and the
  // independent SQL responses are fixtures, so this is a driver rehearsal.
  const bobCookie=bobHeaders.cookie.split('=');
  const cookies=[{name:bobCookie[0],value:bobCookie.slice(1).join('=')}];
  let location='/dashboard/files',switched=false;
  const safari={
    native:{
      info:'synthetic Safari boundary',
      async setCookies(value){assert.deepEqual(value,cookies);switched=true;},
      async navigate(path){
        assert.equal(path,'/dashboard/files');
        assert.ok(switched);
        assert.equal((await wire(origin,path,{headers:bobHeaders})).status,200);
        const catalog=await wire(origin,'/api/files',{headers:bobHeaders});
        assert.equal(catalog.status,200);
        assert.deepEqual(JSON.parse(catalog.body).files,[]);
        location=path;
      },
    },
    async exec(source){
      if(source.includes('/api/account/logout')){
        assert.equal((await wire(origin,'/api/account/logout',{method:'POST',body:'{}',
          headers:{...aliceHeaders,origin,'content-type':'application/json'}})).status,200);
        location='/login';
      }else if(source.includes('querySelectorAll'))return 0;
      else if(source.includes('sessionStorage'))return false;
      else assert.fail('Unexpected browser action');
    },
    async ready(source){assert.equal(location,source.includes('"/login"')?'/login':'/dashboard/files');},
  };

  budget.open(Date.now()+20*60_000);
  const before=budget.snapshot().used;
  await verifyJointSecurity({stage:{budget,ownerHeaders:aliceHeaders,bobHeaders,ownerTokens:[alice.token,bob.token],
    usersWorker:worker,qualification:{owners:[alice,bob]},png,runId,authorizeTextRpc,
    bobBrowser:{native:{cookies:async()=>cookies}}},
    sql(query){
      if(query.includes("clock_timestamp()-interval '1 second'")){
        assert.ok(query.includes(bob.sid)&&query.includes(deadline));
        denials.set(bob.uid,'expired');
        return aged;
      }
      if(query.startsWith('UPDATE auth.sessions')){
        assert.ok(query.includes(aged)&&query.includes(deadline));
        assert.equal(denials.get(bob.uid),'expired');
        denials.delete(bob.uid);
        return 't';
      }
      assert.match(query,/UPDATE site_private[.]business_session_grants/);
      assert.ok(query.includes(alice.grantId));
      denials.set(alice.uid,'revoked');
      return 't';
    },
    readOnly(query){
      if(query.includes('json_build_array'))return JSON.stringify(snapshot);
      if(query.includes("'grantLive'"))return JSON.stringify({deadline,grantLive:true});
      if(query.includes('SELECT to_json(EXISTS'))return 'true';
      if(query.includes("'sessionEnded'")){
        assert.ok(query.includes(alice.sid)&&query.includes('auth.refresh_tokens'));
        const alicePrincipal=auth.principal(new Request(origin,{headers:{authorization:'Bearer '+alice.token}}));
        return JSON.stringify({sessionEnded:!alicePrincipal,refreshEnded:!alicePrincipal});
      }
      assert.ok(query.includes("'activeRuns'")&&query.includes(bob.grantId));
      assert.ok(emergency);
      return JSON.stringify({windows:0,activeRuns:0,session:true,grant:true});
    },
    control:{emergencyClose(id){assert.equal(id,runId);emergency=true;}},
    safari,saveEvidence:(key,value)=>evidence.set(key,value),
  });
  assert.equal(evidence.get('jointRevocation').sameConnection,true);
  assert.equal(evidence.get('safariAccountSwitch').sessionEnded,true);
  assert.deepEqual(evidence.get('jointSecurity').emergency,[403,403]);
  assert.deepEqual(writes.map(row=>[row.actor,row.status]),[[bob.siteId,403],[alice.siteId,403]]);
  assert.deepEqual(native.filter(row=>row.rpc==='read_my_resume_text').map(row=>row.status),[403,200,200,403]);
  assert.ok(!http.some(row=>row.route==='local_failure'));
  const after=budget.snapshot().used;
  assert.equal(after.explicitProjectSaves-before.explicitProjectSaves,2);
  const used=after.totalProtectedHttp-before.totalProtectedHttp;
  const planned=planS49JointHttp({browser:283,loginProtected:6}).security;
  assert.ok(used<=planned,`Security tail used ${used} requests with ${planned} planned`);
  t.diagnostic(`Synthetic security tail used ${used} of ${planned} protected HTTP requests`);
});
