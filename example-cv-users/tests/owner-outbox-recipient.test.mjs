import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID,X509Certificate} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {createPublicationInvalidationSender} from '../lib/publication/owner-outbox-consumer.node.mjs';
import {createPublicationInvalidationRecipient,startPublicationInvalidationRecipient}
  from '../lib/publication/owner-outbox-recipient.node.mjs';

const origin='https://site-invalidation.internal.example-cv.com';
const host=new URL(origin).host;
const pin=Array(32).fill('AB').join(':');
const event={event_id:randomUUID(),site_id:randomUUID(),publication_revision:8,event_type:'unpublished'};
const data=JSON.stringify(event);
const bodySHA256=createHash('sha256').update(data).digest('hex');
const context={trustedFingerprint:pin,peerFingerprint:pin,signal:new AbortController().signal};
const inbound=({method='POST',url='/invalidate',body=data,key=event.event_id,headers=[]}={})=>Object.assign(
  Readable.from([Buffer.from(body)]),{method,url,complete:true,rawHeaders:['Host',host,'Content-Type','application/json',
    'Idempotency-Key',key,...headers]});

test('recipient accepts only the pinned, exact committed event and acknowledges its canonical hash',async()=>{
  const calls=[];
  const handle=createPublicationInvalidationRecipient({origin,executeCommitted(statement,values,signal){
    calls.push({statement,values,signal});
    return [{accepted:true}];
  }});
  const reordered=JSON.stringify({site_id:event.site_id,event_id:event.event_id,publication_revision:8,event_type:'unpublished'});
  for(const wrong of [
    {method:'GET'},{url:'/invalidate?a=1'},{key:randomUUID()},{body:reordered},{body:'x'.repeat(385)},
    {headers:['Authorization','Bearer unexpected']},{headers:['Cookie','unexpected=1']},
    {body:JSON.stringify({...event,publication_revision:0})},
    {body:JSON.stringify({...event,event_type:'wrong'})},
  ])assert.equal((await handle(inbound(wrong),context)).status,404);
  assert.equal((await handle(inbound(),{...context,peerFingerprint:undefined})).status,404);
  assert.deepEqual(calls,[]);
  const response=await handle(inbound(),context);
  assert.equal(response.status,200);
  assert.deepEqual(JSON.parse(response.body),{accepted:true,bodySHA256});
  assert.deepEqual(calls,[{
    statement:'SELECT site_private.accept_publication_invalidation($1::uuid,$2::uuid,$3::bigint,$4::text,$5::text) AS accepted',
    values:[event.event_id,event.site_id,8,'unpublished',bodySHA256],signal:context.signal,
  }]);
});

test('nothing is acknowledged unless the durable SQL transaction succeeds',async()=>{
  const rejected=createPublicationInvalidationRecipient({origin,executeCommitted(){
    throw Object.assign(Error('unknown publication'),{code:'PT404'});
  }});
  assert.equal((await rejected(inbound(),context)).status,404);
  const lost=createPublicationInvalidationRecipient({origin,executeCommitted(){throw Error('connection lost');}});
  assert.equal((await lost(inbound(),context)).status,503);
  await assert.rejects(startPublicationInvalidationRecipient(),/OUTBOX_RECIPIENT_NOT_CONFIGURED/);
});

function material(root,name,extension){
  const key=join(root,name+'.key'),cert=join(root,name+'.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
    '-subj','/CN='+name,'-keyout',key,'-out',cert,'-addext',extension],{stdio:'ignore',timeout:10_000});
  return {key:readFileSync(key,'utf8'),cert:readFileSync(cert,'utf8')};
}

test('the existing sender works with the new mTLS receiver and rejects an unpinned peer',async t=>{
  const root=mkdtempSync(join(tmpdir(),'ecv-invalidation-recipient-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const portProbe=createServer();
  await new Promise(resolve=>portProbe.listen(0,'127.0.0.1',resolve));
  const port=portProbe.address().port;
  await new Promise(resolve=>portProbe.close(resolve));
  const serverTls=material(root,'receiver','subjectAltName=IP:127.0.0.1');
  const worker=material(root,'consumer','extendedKeyUsage=clientAuth');
  const other=material(root,'other','extendedKeyUsage=clientAuth');
  const address='https://127.0.0.1:'+port;
  let accepted=0;
  const server=await startPublicationInvalidationRecipient({enabled:true,origin:address,
    listenHost:'127.0.0.1',listenPort:port,tls:{...serverTls,ca:[worker.cert,other.cert].join('\n')},
    trustedFingerprint:new X509Certificate(worker.cert).fingerprint256,executeCommitted:()=>{
      accepted++;
      return [{accepted:true}];
    },
  });
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const send=credential=>createPublicationInvalidationSender({origin:address,tls:{...credential,ca:serverTls.cert},
    recipientFingerprint:new X509Certificate(serverTls.cert).fingerprint256});
  await assert.rejects(send(other)(event),/OUTBOX_RECEIPT_INVALID/);
  assert.equal(accepted,0);
  await send(worker)(event);
  assert.equal(accepted,1);
});
