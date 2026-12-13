import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID as id,X509Certificate} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {request} from 'node:https';
import {networkInterfaces,tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {ASSET_BUCKET} from '../../lib/business/asset-protocol.mjs';
import {ownerReleaseProjectionOrigin,ownerReleaseFileOrigin} from '../../lib/publication/owner-site-release-contract.ts';
import {visitorLoader} from '../../scripts/s5/pair/services.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {pair} from './fixture.mjs';

function identity(dir,host){
  const cert=join(dir,host+'.crt'),key=join(dir,host+'.key');
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-days','1',
    '-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',cert],{stdio:'pipe'});
  return {cert:readFileSync(cert,'utf8'),key:readFileSync(key,'utf8')};
}

test('isolated projection and media mTLS services honor exact pins, current generations and withdrawal',async t=>{
  assert.ok(Object.values(networkInterfaces()).flat().every(i=>i.internal),'run through the network-none container');
  const dir=mkdtempSync(join(tmpdir(),'pair-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const f=pair();
  const uid=id(),sid=id();
  let reads=0,stopAfterFetch=false;
  const loader=visitorLoader(f.scope,{Client:class{},readCheckpoint:async()=>f.checkpoint,
    openMedia:async()=>({
      async issue(order){
        assert.equal(order.operation,'read');
        assert.equal(order.nativeVersion,f.file.nativeVersion);
        return {...order,id:id(),uid,sid,role:'authenticated',expiresAt:f.scope.until,
          withCredential:send=>send('fixture-only')};
      },
      async witness(input){
        return {...input,allowed:true,uid,sid,role:'authenticated',effectiveRole:'authenticated',
          sessionUser:'supabase_storage_admin',bucket:ASSET_BUCKET,noCache:true};
      },
    }),
  });
  const clientA=identity(dir,'projection-client.example.test'),clientB=identity(dir,'media-client.example.test');
  async function open(instance,origin,port,path,client){
    const host=new URL(origin).hostname;
    const server=identity(dir,host);
    const {start,loadStorageProvider}=await loader(instance);
    const storage=loadStorageProvider?{
      ...(await (await loadStorageProvider()).createScopedStorageBindings({credentialsDirectory:dir})),
      publishableKey:'sb_publishable_test',
      async fetcher(url){
        reads++;
        assert.equal(new URL(url).searchParams.get('versionId'),f.file.nativeVersion);
        if(stopAfterFetch)f.checkpoint.enabled=false;
        return new Response(fixturePng,{headers:{'sb-request-id':id(),
          'content-type':'image/png','content-length':String(fixturePng.length)}});
      },
    }:undefined;
    const listener=await start({listenHost:'127.0.0.1',listenPort:port,enabled:true,
      tls:{...server,ca:clientA.cert+clientB.cert},trustedFingerprint:new X509Certificate(client.cert).fingerprint256,
      async queryReadOnly(sql,[hostname]){
        assert.match(sql,/site_api.read_owner_public_release/);
        assert.equal(hostname,f.locator.hostname);
        return [{release:f.release}];
      },storage});
    t.after(()=>new Promise((resolve,reject)=>listener.close(error=>error?reject(error):resolve())));
    return (payload,peer=client)=>new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,servername:host,agent:false,ca:server.cert,...peer,
        headers:{host,'content-type':'application/json'},path,method:'POST',signal:AbortSignal.timeout(3500)},
      res=>{
        assert.ok(res.socket.authorized);
        const parts=[];
        res.on('error',reject);
        res.on('data',part=>parts.push(part));
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);
      req.end(JSON.stringify(payload));
    });
  }
  const projection=await open('site-projection',ownerReleaseProjectionOrigin,9453,'/current',clientA);
  const media=await open('site-media',ownerReleaseFileOrigin,9454,'/bytes',clientB);
  const host={hostname:f.locator.hostname};
  assert.equal((await projection(host,clientB)).status,404);
  assert.equal((await media(f.locator,clientA)).status,404);
  assert.equal((await projection({hostname:'other.sites.example-cv.com'})).status,404);
  const first=await projection(host);
  assert.equal(first.status,200);
  assert.deepEqual(JSON.parse(first.body),f.release);
  const bytes=await media(f.locator);
  assert.equal(bytes.status,200);
  assert.deepEqual(bytes.body,fixturePng);
  f.checkpoint.bindingId=id();
  assert.equal((await projection(host)).status,503);
  f.checkpoint.bindingId=f.records[0].bindingId;
  f.checkpoint.observedRevision++;
  assert.equal((await projection(host)).status,503);
  f.checkpoint.observedRevision--;
  f.checkpoint.complete=false;
  assert.equal((await projection(host)).status,503);
  f.checkpoint.complete=true;
  f.checkpoint.files[0].nativeVersion=id();
  assert.equal((await media(f.locator)).status,503);
  assert.equal(reads,1);
  f.checkpoint.files[0].nativeVersion=f.file.nativeVersion;
  stopAfterFetch=true;
  const closed=await media(f.locator);
  assert.ok([404,503].includes(closed.status));
  assert.equal(closed.body.includes(fixturePng),false);
  assert.equal(reads,2);
  assert.equal((await projection(host)).status,404);
  f.checkpoint.enabled=true;
  f.checkpoint.state='unpublished';
  f.checkpoint.snapshotId=null;
  assert.equal((await projection(host)).status,404);
  assert.equal((await media(f.locator)).status,404);
  assert.equal(reads,2);
});
