import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync,readFileSync} from 'node:fs';
import {createServer,request} from 'node:https';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {checkOutboxReceiverPeer} from '../s36-hosted/outbox-loopback-receiver.mjs';
import {writeOnce} from '../s36-hosted/r3.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';

function certificate(root,label,extension){
  const key=join(root,label+'.key'),cert=join(root,label+'.pem');
  execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes',
    '-days','1','-subj','/CN='+label,'-keyout',key,'-out',cert,'-addext',extension],
  {cwd:root,timeout:5000,stdio:'ignore'});
  chmodSync(key,0o600);
  return {key:readFileSync(key),cert:readFileSync(cert)};
}

export async function openPublicationReceiver({root,journal,take,onInvalidation}){
  assert.ok(onInvalidation===undefined||typeof onInvalidation==='function');
  const serverTls=certificate(root,'publication-receiver','subjectAltName=IP:127.0.0.1');
  const clientTls=certificate(root,'publication-sender','extendedKeyUsage=clientAuth');
  const clientFingerprint=new X509Certificate(clientTls.cert).fingerprint256;
  const admitted=new Map(),dispatched=new Set(),received=new Set();
  const server=createServer({...serverTls,ca:clientTls.cert,requestCert:true,rejectUnauthorized:true,
    minVersion:'TLSv1.2',headersTimeout:2000,requestTimeout:4000},async (incoming,outgoing)=>{
    try{
      checkOutboxReceiverPeer(incoming,'127.0.0.1:'+server.address().port,clientFingerprint);
      const id=incoming.headers['idempotency-key'];
      const delivery=admitted.get(id);
      assert.ok(delivery&&dispatched.has(id));
      const chunks=[];
      let length=0;
      for await(const chunk of incoming){
        length+=chunk.length;
        assert.ok(length<=1024);
        chunks.push(chunk);
      }
      assert.ok(incoming.complete);
      const body=Buffer.concat(chunks);
      assert.deepEqual(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)),delivery.event);
      assert.ok(!received.has(id));
      received.add(id);
      if(onInvalidation)await onInvalidation(Object.freeze({...delivery.event}));
      const receipt={...delivery.event,bodySHA256:createHash('sha256').update(body).digest('hex'),
        mutualTLS:true,replyInterrupted:delivery.loseReply};
      writeOnce(join(journal,'outbox-'+id+'.json'),receipt);
      if(delivery.loseReply){outgoing.destroy();return;}
      outgoing.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      outgoing.end(JSON.stringify({accepted:true,bodySHA256:receipt.bodySHA256}));
    }catch{
      if(!outgoing.headersSent)outgoing.writeHead(503,{'Cache-Control':'no-store'});
      outgoing.end();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  return {
    port,
    admit({event_id,site_id,publication_revision,event_type},{loseReply=false}={}){
      assert.ok(uuid(event_id)&&uuid(site_id)&&Number.isSafeInteger(publication_revision)&&publication_revision>0);
      assert.ok(['published','unpublished'].includes(event_type));
      assert.ok(admitted.size<2&&!admitted.has(event_id));
      admitted.set(event_id,{event:{event_id,site_id,publication_revision,event_type},loseReply});
    },
    send(id){
      const delivery=admitted.get(id);
      assert.ok(delivery&&!dispatched.has(id),'S411_EVENT_NOT_UNIQUELY_ADMITTED');
      take();
      dispatched.add(id);
      const body=JSON.stringify(delivery.event);
      return new Promise((resolve,reject)=>{
        const dispatch=request({...clientTls,ca:serverTls.cert,hostname:'127.0.0.1',port,path:'/invalidate',
          method:'POST',agent:false,signal:AbortSignal.timeout(4000),headers:{
            'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),'Idempotency-Key':id,
          }},async response=>{
          try{
            assert.equal(response.socket.authorized,true);
            const chunks=[];
            let received=0;
            for await(const chunk of response){
              received+=chunk.length;
              assert.ok(received<=1024);
              chunks.push(chunk);
            }
            assert.equal(response.statusCode,200);
            const reply=JSON.parse(Buffer.concat(chunks));
            assert.deepEqual(reply,{accepted:true,bodySHA256:createHash('sha256').update(body).digest('hex')});
            resolve(reply);
          }catch(error){reject(error);}
        });
        dispatch.once('error',reject);
        dispatch.end(body);
      });
    },
    async close(){
      server.closeAllConnections();
      await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      assert.equal(await localSocketClosed({host:'127.0.0.1',port}),true);
    },
  };
}
