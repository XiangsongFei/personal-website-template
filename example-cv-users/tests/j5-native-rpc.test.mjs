import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync,mkdirSync,readFileSync,realpathSync,renameSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {test} from 'node:test';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {bindJ5NativeRpc,j5OriginalObservation} from '../scripts/j5/native-rpc.mjs';
import {openJ5RpcJournal} from '../scripts/j5/rpc-journal.mjs';

const native='j5_owner_site_version';
const unixRoot=realpathSync('/tmp');
const nativeTestAvailable=unixRoot==='/private/tmp';

test('J5 owned Unix transport confines RPCs and requires an independent original-key observation after a lost reply',{
  skip:!nativeTestAvailable,
},async()=>{
  const run='j5-'+randomBytes(8).toString('hex');
  const identity='1'.repeat(64);
  const root=join(unixRoot,'ecv-'+run),socketPath=join(root,'rest.sock');
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk={...publicKey.export({format:'jwk'}),kid:run};
  const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const owners=Array.from({length:2},()=>{
    const uid=randomUUID(),sid=randomUUID(),siteId=randomUUID();
    const payload={sub:uid,session_id:sid,iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false};
    const message=part({alg:'ES256',kid:run})+'.'+part(payload);
    const signature=sign('sha256',Buffer.from(message),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
    return {uid,sid,siteId,token:message+'.'+signature};
  });
  const [alice,bob]=owners;
  const evidence=[],charges=[],requests=[],queries=[];
  const command={requestId:randomUUID(),name:" Alice's closed version ",expected:{siteId:alice.siteId}};
  let lost=false,visible=false,persistEvidence=false,changeSocket=false,lostRequest;
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    const args=JSON.parse(body);
    requests.push({path:req.url,profile:req.headers['content-profile'],auth:req.headers.authorization===('Bearer '+alice.token),
      action:args.action,target:args.target});
    if(req.url==='/rpc/j5_owner_private_restore'){
      res.writeHead(404,{'content-type':'application/json'});
      res.end(JSON.stringify({code:'PT404'}));
      return;
    }
    if(args.action==='create'&&(!lost||args.command.requestId===lostRequest)){
      lost=true;
      req.socket.destroy();
      return;
    }
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({state:'confirmed',siteId:alice.siteId,requestId:command.requestId}));
  });
  mkdirSync(root,{mode:0o700});
  try{
    server.listen(socketPath);
    await once(server,'listening');
    chmodSync(socketPath,0o600);
    const bridge=bindJ5NativeRpc({run,identity,socketPath,owners,jwk,
      charge:cost=>charges.push(cost),async record(value){
        if(value.state==='persisted'&&!persistEvidence)throw Error('J5_TEST_EVIDENCE_WRITE');
        evidence.push(value);
        if(changeSocket&&value.state==='dispatching'){
          await Promise.resolve();
          renameSync(socketPath,join(root,'moved.sock'));
          writeFileSync(socketPath,'',{flag:'wx',mode:0o600});
        }
      },
      observe:sql=>{queries.push(sql);return visible;}});
    const call=(action,body=command,{actor=alice,target=alice.siteId,path=native,cookie}={})=>
      bridge.fetch(new Request('https://users.appearance.example.invalid/rpc/'+path,{method:'POST',
        headers:{'content-type':'application/json',authorization:'Bearer '+actor.token,...(cookie?{cookie}:{})},
        body:JSON.stringify({target,action,command:body})}));
    assert.equal((await call('create',command,{actor:bob})).status,403);
    assert.equal((await call('create',command,{path:'create_site'})).status,403);
    assert.equal((await call('create',command,{cookie:'unrelated=1'})).status,403);
    assert.equal((await call('remove',command)).status,400);
    assert.equal(requests.length,0);
    await assert.rejects(call('create'));
    assert.deepEqual(evidence.map(row=>row.state),['dispatching','UNKNOWN']);
    const [original]=bridge.pending();
    assert.equal(original.requestId,command.requestId);
    assert.equal((await call('create',{...command,requestId:randomUUID()})).status,503);
    assert.equal((await call('receipt',{...command,name:'changed'})).status,503);
    assert.equal((await call('receipt')).status,503);
    assert.deepEqual(bridge.pending(),[original]);
    visible=true;
    await assert.rejects(call('receipt'),/J5_TEST_EVIDENCE_WRITE/);
    assert.deepEqual(bridge.pending(),[original]);
    assert.equal((await call('create',{...command,requestId:randomUUID()})).status,503);
    persistEvidence=true;
    assert.equal((await call('receipt',{expected:command.expected,name:command.name,requestId:command.requestId})).status,200);
    assert.deepEqual(bridge.pending(),[]);
    assert.equal(await bridge.confirm(original),true);
    const missing={requestId:randomUUID(),sourceVersionId:randomUUID(),expected:command.expected};
    const rejection=await call('restore',missing,{path:'j5_owner_private_restore'});
    assert.deepEqual([rejection.status,(await rejection.json()).code],[404,'PT404']);
    assert.deepEqual(bridge.pending(),[]);
    changeSocket=true;
    await assert.rejects(call('create',{...command,requestId:randomUUID()}),/J1_A_REST_SOCKET/);
    assert.deepEqual(bridge.pending(),[]);
    assert.equal((await call('create')).status,503);
    assert.deepEqual(requests,[
      {path:'/rpc/'+native,profile:'site_api',auth:true,action:'create',target:alice.siteId},
      {path:'/rpc/'+native,profile:'site_api',auth:true,action:'receipt',target:alice.siteId},
      {path:'/rpc/'+native,profile:'site_api',auth:true,action:'receipt',target:alice.siteId},
      {path:'/rpc/'+native,profile:'site_api',auth:true,action:'receipt',target:alice.siteId},
      {path:'/rpc/j5_owner_private_restore',profile:'site_api',auth:true,action:'restore',target:alice.siteId},
    ]);
    assert.deepEqual(charges.filter(row=>row.rpc||row.sql),[
      {rpc:1,nativeWrites:1},{rpc:1,keyReads:1},{sql:1,keyReads:1},{rpc:1,keyReads:1},{sql:1,keyReads:1},
      {rpc:1,keyReads:1},{sql:1,keyReads:1},{rpc:1,nativeWrites:1},{rpc:1,nativeWrites:1},
    ]);
    assert.deepEqual(evidence.map(row=>row.state),[
      'dispatching','UNKNOWN','persisted','dispatching','rejected','dispatching','not-dispatched',
    ]);
    assert.ok(queries.every(sql=>sql.startsWith('BEGIN READ ONLY;')&&sql.includes(root+'/pgsock')&&
      sql.includes(`FROM site_private.j5_site_versions`)&&sql.includes(`btrim(`)&&sql.includes("Alice''s")));
    assert.ok(queries.every(sql=>owners.every(owner=>!sql.includes(owner.token))));
    assert.throws(()=>j5OriginalObservation({run,identity},original,{...command,name:'changed'}),/J5_NATIVE_ORIGINAL_DIGEST/);

    unlinkSync(socketPath);
    renameSync(join(root,'moved.sock'),socketPath);
    for(const reason of ['freeze','UNKNOWN']){
      const directory=join(root,reason);
      mkdirSync(directory,{mode:0o700});
      const journal=openJ5RpcJournal({directory,run});
      assert.throws(()=>openJ5RpcJournal({directory,run}),{code:'EEXIST'});
      const paused={...command,requestId:randomUUID()};
      const entered=Promise.withResolvers(),release=Promise.withResolvers(),meter=[];
      const race=bindJ5NativeRpc({run,identity,socketPath,owners,jwk,charge:cost=>meter.push(cost),observe:()=>true,
        async record(event){
          journal.record(event);
          if(event.state==='dispatching'&&event.requestId===paused.requestId){
            entered.resolve();
            await release.promise;
          }
        }});
      const submit=body=>race.fetch(new Request('https://users.appearance.example.invalid/rpc/'+native,
        {method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+alice.token},
          body:JSON.stringify({target:alice.siteId,action:'create',command:body})}));
      const before=requests.length,waiting=submit(paused);
      try{
        await entered.promise;
        if(reason==='freeze')race.freeze();
        else{
          lostRequest=randomUUID();
          await assert.rejects(submit({...command,requestId:lostRequest}));
          assert.equal(await race.confirm(race.pending()[0]),true);
          assert.deepEqual(race.pending(),[]);
        }
        release.resolve();
        assert.equal((await waiting).status,503);
        const lines=readFileSync(journal.path,'utf8').trimEnd().split('\n').map(JSON.parse);
        assert.deepEqual(lines.map(row=>row.sequence),lines.map((_,index)=>index+1));
        assert.deepEqual(lines.filter(row=>row.requestId===paused.requestId).map(row=>row.state),['dispatching','not-dispatched']);
        assert.equal(requests.length-before,reason==='freeze'?0:1);
        assert.equal(meter.filter(cost=>cost.nativeWrites).length,reason==='freeze'?0:1);
        assert.ok(lines.every(row=>!Object.hasOwn(row,'token')));
      }finally{
        release.resolve();
        await waiting.catch(()=>{});
        journal.close();
      }
    }
  }finally{
    await new Promise(resolve=>server.close(resolve));
    rmSync(root,{recursive:true});
  }
});
