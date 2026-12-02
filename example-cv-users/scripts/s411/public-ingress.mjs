import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,readFileSync} from 'node:fs';
import {createServer,request} from 'node:https';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {localSocketClosed} from '../s49/native-services.mjs';

export const publicationHosts=Object.freeze(['alice','bob','inactive','unbound'].map(
  name=>name+'.sites.example.test',
));

function publicCertificate(root,hosts){
  const key=join(root,'publication-public.key');
  const cert=join(root,'publication-public.pem');
  execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes',
    '-days','1','-subj','/CN='+hosts[0],'-keyout',key,'-out',cert,
    '-addext','subjectAltName='+hosts.map(hostname=>'DNS:'+hostname).join(',')],
  {cwd:root,timeout:5000,stdio:'ignore'});
  chmodSync(key,0o600);
  return {key:readFileSync(key),cert:readFileSync(cert)};
}

export async function openPublicationIngress({root,dispatch,take,record,hosts=publicationHosts}){
  assert.ok(Array.isArray(hosts)&&hosts.length>0&&hosts.length<=4&&new Set(hosts).size===hosts.length&&
    hosts.every(hostname=>typeof hostname==='string'&&/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/.test(hostname)),
    'PUBLICATION_INGRESS_HOSTS');
  const addresses=Object.freeze([...hosts]);
  const tls=publicCertificate(root,addresses);
  const server=createServer({...tls,minVersion:'TLSv1.2',headersTimeout:2000,requestTimeout:5000},
    async (incoming,outgoing)=>{
      try{
        assert.equal(incoming.socket.remoteAddress,'127.0.0.1');
        take();
        const {host}=incoming.headers;
        if(!addresses.includes(host)||host!==incoming.socket.servername||
          !incoming.url?.startsWith('/')||incoming.url.startsWith('//')){
          outgoing.writeHead(421,{'Cache-Control':'no-store'});
          outgoing.end();
          record({status:421,forwarded:false});
          return;
        }
        const url=new URL(incoming.url,'https://'+host);
        assert.equal(url.origin,'https://'+host);
        const response=await dispatch(url.href,{method:incoming.method,headers:incoming.headers,redirect:'manual'});
        assert.equal(response.headers.has('set-cookie'),false);
        outgoing.writeHead(response.status,Object.fromEntries(response.headers));
        record({host,status:response.status,forwarded:true});
        if(response.body)await pipeline(Readable.fromWeb(response.body),outgoing);
        else outgoing.end();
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
    read(hostname,{path='/',headers={},method='GET'}={}){
      assert.ok(addresses.includes(hostname));
      return new Promise((resolve,reject)=>{
        const probe=request({hostname:'127.0.0.1',servername:hostname,port,path,method,
          ca:tls.cert,headers:{Host:hostname,...headers},
          signal:AbortSignal.timeout(8000),agent:false},async response=>{
          try{
            assert.equal(response.socket.authorized,true);
            const chunks=[];
            let length=0;
            for await(const chunk of response){
              length+=chunk.length;
              assert.ok(length<=192_000);
              chunks.push(chunk);
            }
            const body=Buffer.concat(chunks);
            resolve(new Response(body.length?body:null,{status:response.statusCode,
              headers:response.headers}));
          }catch(error){reject(error);}
        });
        probe.once('error',reject);
        probe.end();
      });
    },
    async close(){
      server.closeAllConnections();
      await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
      assert.equal(await localSocketClosed({host:'127.0.0.1',port}),true);
    },
  };
}
