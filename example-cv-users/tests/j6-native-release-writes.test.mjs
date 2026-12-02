import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {chmodSync,mkdirSync,rmSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {test} from 'node:test';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {j6aNativeTarget} from '../scripts/j6/native-target.mjs';
import {bindJ6NativeReleaseWrites} from '../scripts/j6/native-release-writes.mjs';

test('J6 native release binding gates dispatch and reconciles a lost acknowledgment on the exact original',{
  skip:process.platform!=='darwin',
},async t=>{
  const run='j6-a-'+randomBytes(8).toString('hex');
  const {root,restSocket:socketPath}=j6aNativeTarget(run);
  mkdirSync(root,{mode:0o700});
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk={...publicKey.export({format:'jwk'}),kid:'j6-local-fixture'};
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const owners=[0,1].map(()=>{
    const uid=randomUUID(),sid=randomUUID(),siteId=randomUUID();
    const part=encode({alg:'ES256',kid:jwk.kid})+'.'+encode({sub:uid,session_id:sid,iss:issuer,
      aud:'authenticated',role:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+60});
    return {uid,sid,siteId,token:part+'.'+sign('sha256',Buffer.from(part),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
  });
  const [alice,bob]=owners;
  const initial={action:'publish',requestId:randomUUID(),publicationRevision:0,sourceVersionId:randomUUID()};
  const withdraw={action:'withdraw',requestId:randomUUID(),publicationRevision:1,sourceVersionId:null};
  const plan=[initial,{...withdraw,requestId:null}].map(command=>({siteId:alice.siteId,command}));
  const native=[];
  const server=createServer(async (request,response)=>{
    const chunks=[];
    for await(const chunk of request)chunks.push(chunk);
    const {target,view_key,command}=JSON.parse(Buffer.concat(chunks));
    assert.equal(request.headers.authorization,'Bearer '+alice.token);
    native.push({target,view:view_key,key:command.requestId});
    if(view_key==='submit'&&command.requestId===initial.requestId){
      response.writeHead(502,{'Content-Type':'application/json'});
      response.end('{}');
      return;
    }
    response.writeHead(200,{'Content-Type':'application/json'});
    response.end(JSON.stringify({state:'confirmed',receipt:{site_id:target,requestId:command.requestId,digest:'a'.repeat(64)}}));
  });
  t.after(()=>{server.close();rmSync(root,{recursive:true,force:true});});
  server.listen(socketPath);
  await once(server,'listening');
  chmodSync(socketPath,0o600);
  const events=[],confirmed=[];
  const dependencies={run,socketPath,owners,jwk,plan,take(){},reconcile(evidence){confirmed.push(evidence.requestId);return true;}};
  const request=(view,command,owner=alice)=>new Request('https://users.j6-owner-release.example.invalid/rpc/j6_owner_release',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},
    body:JSON.stringify({target:alice.siteId,view_key:view,command})});
  let frozen;
  frozen=bindJ6NativeReleaseWrites({...dependencies,record(event){
    events.push(event);
    if(event.state==='dispatching')frozen.freeze();
  }});
  assert.equal((await frozen.fetch(request('submit',initial))).status,503);
  assert.deepEqual(events.map(event=>event.state),['dispatching','not-dispatched']);
  assert.equal(native.length,0);

  const bound=bindJ6NativeReleaseWrites({...dependencies,record:event=>events.push(event)});
  assert.equal((await bound.fetch(request('submit',initial,bob))).status,403);
  assert.equal((await bound.fetch(request('submit',{...initial,sourceVersionId:randomUUID()}))).status,403);
  assert.equal((await bound.fetch(request('submit',initial))).status,503);
  assert.deepEqual(bound.pending(),[initial.requestId]);
  assert.equal((await bound.fetch(request('submit',withdraw))).status,503);
  assert.equal((await bound.fetch(request('receipt',withdraw))).status,503);
  assert.equal((await bound.fetch(request('receipt',initial))).status,200);
  assert.deepEqual(bound.pending(),[]);
  assert.equal((await bound.fetch(request('receipt',withdraw))).status,403);
  assert.equal((await bound.fetch(request('submit',withdraw))).status,200);
  assert.equal((await bound.fetch(request('submit',{...withdraw,requestId:randomUUID()}))).status,403);
  assert.deepEqual(native.map(({view,key})=>[view,key]),[
    ['submit',initial.requestId],['receipt',initial.requestId],['submit',withdraw.requestId],
  ]);
  assert.deepEqual(confirmed,[initial.requestId,withdraw.requestId]);
  assert.ok(!JSON.stringify(events).includes(alice.token));
});
