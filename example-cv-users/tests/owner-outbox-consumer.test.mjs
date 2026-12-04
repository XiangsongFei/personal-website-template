import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID,X509Certificate} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {createServer as createTcpServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {createOwnerOutboxConsumer,createPublicationInvalidationSender,startOwnerOutboxScheduler}
  from '../lib/publication/owner-outbox-consumer.node.mjs';
import {startPublicationInvalidationRecipient} from '../lib/publication/owner-outbox-recipient.node.mjs';
import {openOutbox} from '../ops/sgp1/outbox.mjs';

function fixture(s,{enabled=true,pointer=5,mode='normal',leaseRemaining=20_000}={}){
  const row={id:randomUUID(),site_id:randomUUID(),publication_revision:5,event_type:'published',
    state:'pending',lease_generation:0,dispatch_started_at:null};
  const calls=[];
  const query=async(sql,values)=>{
    assert.match(sql,/current_database\(\)='postgres'\s+AND session_user='ecv_owner_outbox_login' AND current_user=session_user/);
    const action=/THEN site_private\.(\w+)\(/.exec(sql)[1];
    calls.push(action);
    if(!enabled)throw Error('OUTBOX_DISABLED');
    if(action!=='list_owner_outbox')assert.equal(values[0],action==='read_text_outbox_publication'?row.site_id:row.id);
    const result=()=>[{result:{...row}}];
    switch(action){
      case 'list_owner_outbox':return [{result:['pending','failed','leased'].includes(row.state)?[row.id]:[]}];
      case 'read_text_outbox':return result();
      case 'claim_text_outbox':{
        const [,worker,token,generation,retry,leaseMs]=values;
        assert.equal(leaseMs,20_000);
        assert.equal(retry,row.state==='failed');
        if(generation!==row.lease_generation||row.state==='leased')throw Error('LEASE_BUSY');
        Object.assign(row,{lease_owner:worker,lease_token:token,lease_generation:generation+1,
          lease_until:Date.now()+leaseRemaining,dispatch_started_at:null,state:'leased'});
        return [{result:{claimed:true,record:{...row}}}];
      }
      case 'read_text_outbox_publication':return [{result:{publication_revision:pointer,state:'published'}}];
    }
    assert.deepEqual(values.slice(1,4),[row.lease_owner,row.lease_token,row.lease_generation]);
    switch(action){
      case 'start_text_outbox':
        row.dispatch_started_at=Date.now();
        if(mode==='lost-start')throw Error('LOST_START_REPLY');
        return result();
      case 'finish_text_outbox':
        if(mode==='finish-rejected')throw Error('POINTER_CHANGED');
        assert.equal(values[5],pointer);
        row.state=values[4];
        if(mode==='lost-finish')throw Error('LOST_FINISH_REPLY');
        return result();
      case 'unknown_text_outbox':
        assert.ok(row.dispatch_started_at!==null);
        row.state='unknown';
        return result();
      default:throw Error('UNEXPECTED_SQL');
    }
  };
  return {row,calls,query,...createOwnerOutboxConsumer({enabled:true,query,send:s})};
}

test('a single consumer owns each dispatch and reconciliation reads a committed receipt',async()=>{
  const deliveries=[];
  const f=fixture(async event=>deliveries.push(event),{mode:'lost-finish'});
  const race=await Promise.all([f.consume(f.row.id),f.consume(f.row.id)]);
  assert.ok(race.includes('delivered'));
  assert.equal(await f.consume(f.row.id),'delivered');
  assert.deepEqual(deliveries,[{event_id:f.row.id,site_id:f.row.site_id,publication_revision:5,event_type:'published'}]);
  assert.equal(f.calls.filter(c=>c==='start_text_outbox').length,1);
  assert.ok(!f.calls.includes('unknown_text_outbox'));
});

test('stale pointers retire before egress and uncertain dispatch stays terminal',async()=>{
  for(const [options,result,sent] of [
    [{pointer:6},'superseded',0],
    [{mode:'lost-start'},'unknown',0],
    [{leaseRemaining:3000},'unknown',0],
    [{mode:'finish-rejected'},'unknown',1],
    [{},'unknown',1],
  ]){
    let delivered=0;
    const f=fixture(async()=>{
      delivered++;
      if(options.mode!=='finish-rejected')throw Error('LOST_RECIPIENT_REPLY');
    },options);
    assert.equal(await f.consume(f.row.id),result);
    assert.equal(await f.consume(f.row.id),result);
    assert.equal(delivered,sent);
  }
});

test('bounded discovery excludes completed work and invalid batches have zero egress',async()=>{
  let deliveries=0;
  const f=fixture(async()=>{deliveries++;});
  assert.deepEqual(await f.drain(1),['delivered']);
  assert.deepEqual(await f.drain(1),[]);
  await assert.rejects(f.drain(6),/BATCH_SIZE_INVALID/);
  assert.equal(deliveries,1);
  const invalid=createOwnerOutboxConsumer({enabled:true,query:async()=>[{result:[f.row.id,f.row.id]}],
    send:async()=>assert.fail('duplicate batch dispatched')});
  await assert.rejects(invalid.drain(2),/BATCH_INVALID/);
});

test('a disabled SQL gate and a missing event cannot reach the sender',async()=>{
  assert.throws(()=>createOwnerOutboxConsumer(),/NOT_CONFIGURED/);
  const f=fixture(async()=>assert.fail('disabled consumer dispatched'),{enabled:false});
  assert.equal(await f.consume(f.row.id),'deferred');
  const missing=createOwnerOutboxConsumer({enabled:true,query:async()=>[{result:null}],
    send:async()=>assert.fail('missing event dispatched')}).consume;
  assert.equal(await missing(f.row.id),'unavailable');
});

function tlsMaterial(root,name,extension){
  const key=join(root,name+'.key');
  const cert=join(root,name+'.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
    '-subj','/CN='+name,'-keyout',key,'-out',cert,'-addext',extension],{stdio:'ignore',timeout:10_000});
  return {key:readFileSync(key,'utf8'),cert:readFileSync(cert,'utf8')};
}

test('SGP1 starts each Outbox identity with separate credentials and drains one local mTLS receipt',
  {timeout:15_000}, async t=>{
    const root=mkdtempSync(join(tmpdir(),'ecv-outbox-service-'));
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    const recipientHost='outbox-invalidation.internal.example-cv.com';
    const recipientTls=tlsMaterial(root,'sgp1-invalidation','subjectAltName=DNS:'+recipientHost+',IP:127.0.0.1');
    const senderTls=tlsMaterial(root,'sgp1-dispatch','extendedKeyUsage=clientAuth');
    const pin=tls=>new X509Certificate(tls.cert).fingerprint256;
    const databaseHost='db.makwjnbubmrmopjhzror.supabase.co';
    function makeCredentials(name,tls,peer,password){
      const directory=join(root,name);
      mkdirSync(directory);
      for (const [file,value] of Object.entries({
        settings:JSON.stringify({enabled:true,databaseHost,peerFingerprint:pin(peer)}),
        'db-ca':recipientTls.cert,'db-password':password,
        'tls-ca':peer.cert,'tls-cert':tls.cert,'tls-key':tls.key,
      })) writeFileSync(join(directory,file),value);
      return directory;
    }
    const senderDirectory=makeCredentials('sender',senderTls,recipientTls,' sender fixture ');
    const recipientDirectory=makeCredentials('invalidation',recipientTls,senderTls,' recipient fixture ');
    const unused=()=>assert.fail('closed service loaded the Outbox bundle');
    await assert.rejects(openOutbox('other',senderDirectory,{load:unused}),/OUTBOX_NOT_CONFIGURED/);
    const controller=new AbortController();
    controller.abort();
    await assert.rejects(openOutbox('sender',senderDirectory,{
      signal:controller.signal,load:async()=>({startOwnerOutboxScheduler:unused}),
    }),{name:'AbortError'});
    const reservation=createTcpServer();
    await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
    const localPort=reservation.address().port;
    await new Promise(resolve=>reservation.close(resolve));
    const localOrigin='https://127.0.0.1:'+localPort;
    const event=fixture(()=>assert.fail('test must use the mTLS receiver'));
    const receipts=[];
    class Client { constructor(){ assert.fail('test must stay offline'); } }
    function assertIdentity(options,password){
      assert.equal(options.enabled,true);
      assert.equal(options.database.Client,Client);
      assert.equal(options.database.host,databaseHost);
      assert.equal(options.database.timeoutMs,3000);
      assert.equal(options.database.readPassword(),password);
    }
    const recipient=await openOutbox('invalidation',recipientDirectory,{load:async role=>{
      assert.equal(role,'invalidation');
      return {Client,startPublicationInvalidationRecipient(options){
        assertIdentity(options,' recipient fixture ');
        assert.equal(options.origin,'https://'+recipientHost+':9460');
        assert.equal(options.listenHost,'127.0.0.1');
        assert.equal(options.listenPort,9456);
        assert.equal(options.trustedFingerprint,pin(senderTls));
        const {database,...config}=options;
        return startPublicationInvalidationRecipient({...config,listenPort:localPort,origin:localOrigin,
          async executeCommitted(sql,values){
            assert.match(sql,/site_private\.accept_publication_invalidation/);
            receipts.push(values);
            return [{accepted:true}];
          },
        });
      }};
    }});
    t.after(()=>{recipient.stop();return recipient.done;});
    const report=Promise.withResolvers();
    const sender=await openOutbox('sender',senderDirectory,{report:report.resolve,load:async role=>{
      assert.equal(role,'sender');
      return {Client,startOwnerOutboxScheduler(options){
        assertIdentity(options,' sender fixture ');
        assert.equal(options.intervalMs,15_000);
        assert.equal(options.batchSize,5);
        assert.equal(options.recipient.origin,'https://'+recipientHost+':9460');
        assert.equal(options.recipient.recipientFingerprint,pin(recipientTls));
        const {database,...config}=options;
        return startOwnerOutboxScheduler({...config,query:event.query,recipient:{...config.recipient,origin:localOrigin}});
      }};
    }});
    t.after(()=>{sender.stop();return sender.done;});
    assert.deepEqual(await report.promise,{state:'batch',outcomes:['delivered']});
    sender.stop();
    await sender.done;
    assert.equal(receipts.length,1);
    assert.deepEqual(receipts[0].slice(0,4),[event.row.id,event.row.site_id,5,'published']);
    assert.match(receipts[0][4],/^[a-f0-9]{64}$/);
    assert.equal(event.row.state,'delivered');
    assert.equal(event.calls.filter(action=>action==='list_owner_outbox').length,1);
  });

test('the scheduler resumes discovery after a failure and stops before the next event',{timeout:15_000},async t=>{
  assert.throws(()=>startOwnerOutboxScheduler(),/OUTBOX_SCHEDULER_NOT_CONFIGURED/);
  const root=mkdtempSync(join(tmpdir(),'ecv-owner-outbox-scheduler-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const serverTls=tlsMaterial(root,'recipient','subjectAltName=IP:127.0.0.1');
  const clientTls=tlsMaterial(root,'sender','extendedKeyUsage=clientAuth');
  const rows=[fixture(()=>assert.fail('unexpected fixture sender')),fixture(()=>assert.fail('unexpected fixture sender'))];
  const arrived=Promise.withResolvers();
  const release=Promise.withResolvers();
  const received=[];
  const server=createServer({...serverTls,ca:clientTls.cert,requestCert:true,rejectUnauthorized:true},async(req,res)=>{
    try{
      assert.equal(req.socket.authorized,true);
      assert.equal(req.url,'/invalidate');
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      const body=Buffer.concat(chunks);
      const event=JSON.parse(body);
      assert.equal(req.headers['idempotency-key'],event.event_id);
      received.push(event.event_id);
      arrived.resolve();
      await release.promise;
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({accepted:true,bodySHA256:createHash('sha256').update(body).digest('hex')}));
    }catch(error){
      arrived.reject(error);
      res.destroy();
    }
  });
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));

  let lists=0;
  const reports=[];
  const scheduler=startOwnerOutboxScheduler({
    enabled:true,intervalMs:5,batchSize:2,report:result=>reports.push(result),
    recipient:{
      origin:'https://127.0.0.1:'+server.address().port,
      tls:{...clientTls,ca:serverTls.cert},
      recipientFingerprint:new X509Certificate(serverTls.cert).fingerprint256,
    },
    async query(sql,values){
      if(sql.includes('list_owner_outbox')){
        if(++lists===1)throw Error('TEMPORARY_DISCOVERY_FAILURE');
        return [{result:rows.map(({row})=>row.id)}];
      }
      const owned=rows.find(({row})=>row.id===values[0]||row.site_id===values[0]);
      assert.ok(owned);
      return owned.query(sql,values);
    },
  });
  t.after(()=>{scheduler.stop();release.resolve();return scheduler.done;});
  await arrived.promise;
  // There is still one in-flight batch after multiple configured intervals.
  await wait(30);
  assert.equal(lists,2);
  scheduler.stop();
  release.resolve();
  await scheduler.done;
  assert.equal(lists,2);
  assert.deepEqual(received,[rows[0].row.id]);
  assert.equal(rows[0].row.state,'delivered');
  assert.deepEqual(rows[1].calls,[]);
  assert.deepEqual(reports,[{state:'unavailable'},{state:'batch',outcomes:['delivered']}]);
});

test('the fixed recipient needs mutual TLS and returns a receipt for the exact bytes',{timeout:20_000},async t=>{
  const root=mkdtempSync(join(tmpdir(),'ecv-owner-outbox-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const head=tlsMaterial(root,'recipient','subjectAltName=IP:127.0.0.1');
  const client=tlsMaterial(root,'sender','extendedKeyUsage=clientAuth');
  const recipientFingerprint=new X509Certificate(head.cert).fingerprint256;
  const event={event_id:randomUUID(),site_id:randomUUID(),publication_revision:5,event_type:'published'};
  const received=[];
  let reply='ok';
  const server=createServer({...head,ca:client.cert,requestCert:true,rejectUnauthorized:true},async(req,res)=>{
    try{
      assert.equal(req.socket.authorized,true);
      assert.equal(req.url,'/invalidate');
      assert.equal(req.method,'POST');
      assert.equal(req.headers['idempotency-key'],event.event_id);
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      const body=Buffer.concat(chunks);
      assert.deepEqual(JSON.parse(body),event);
      received.push(body);
      if(reply==='drop'){res.destroy();return;}
      if(reply==='redirect'){res.writeHead(307,{Location:'/elsewhere'}).end();return;}
      const bodySHA256=reply==='bad-hash'?'0'.repeat(64):createHash('sha256').update(body).digest('hex');
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({accepted:true,bodySHA256}));
    }catch(error){
      res.destroy(error);
    }
  });
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+server.address().port;
  const config={origin,tls:{...client,ca:head.cert},recipientFingerprint};
  const send=createPublicationInvalidationSender(config);
  await send(event);
  for(const invalid of ['bad-hash','redirect','drop']){
    reply=invalid;
    await assert.rejects(send(event));
  }
  await assert.rejects(createPublicationInvalidationSender({...config,
    recipientFingerprint:new X509Certificate(client.cert).fingerprint256})(event),/RECIPIENT_IDENTITY/);
  await assert.rejects(createPublicationInvalidationSender({...config,
    tls:{...head,ca:head.cert}})(event));
  assert.equal(received.length,4);
  assert.throws(()=>createPublicationInvalidationSender({...config,origin:origin+'/alternate'}),/NOT_CONFIGURED/);
});
