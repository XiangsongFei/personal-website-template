import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {TARGET} from '../lib/config.ts';
import {ASSET_BUCKET} from '../lib/business/asset-protocol.mjs';
import {createOwnerPublicMediaStorage,handleOwnerPublicMedia,startOwnerPublicMediaService}
  from '../lib/publication/owner-public-media.node.mjs';
import {ownerReleaseFileOrigin} from '../lib/publication/owner-site-release-contract.ts';

const authority=new URL(ownerReleaseFileOrigin).host;
const fingerprint=Array(32).fill('AB').join(':');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=','base64');
const digest=createHash('sha256').update(png).digest('hex');

function fixture(){
  const locator={hostname:'public-owner.sites.example-cv.com',siteId:randomUUID(),assetId:randomUUID(),version:randomUUID(),
    snapshotId:randomUUID(),publicationRevision:2,referenceId:randomUUID()};
  const image={slot:'avatar',assetId:locator.assetId,nativeVersion:locator.version,objectVersion:randomUUID(),
    kind:'avatar',displayName:'image.png',size:png.length,sha256:digest};
  const projection={origin:'https://'+locator.hostname,siteId:locator.siteId,snapshotId:locator.snapshotId,
    publicationRevision:locator.publicationRevision,snapshot:{material:{appearance:null,files:[image]}},
    references:[{slot:image.slot,referenceId:locator.referenceId}]};
  const request=({input=locator,raw=JSON.stringify(input),method='POST',url='/bytes',headers=[]}={})=>
    Object.assign(Readable.from([Buffer.from(raw)]),{method,url,complete:true,
      rawHeaders:['Host',authority,'Content-Type','application/json',...headers]});
  const context={trustedFingerprint:fingerprint,peerFingerprint:fingerprint,signal:new AbortController().signal};
  const objectKey=[locator.siteId,image.assetId,image.objectVersion+'.png'].join('/');
  return {locator,image,projection,request,context,objectKey};
}

test('public media serves only the selected native version after a second projection read',async()=>{
  const {locator,image,projection,request,context,objectKey}=fixture();
  const reads=[];
  const response=await handleOwnerPublicMedia(request(),{...context,
    async readProjection(hostname,signal){
      assert.equal(hostname,locator.hostname);
      assert.equal(signal,context.signal);
      reads.push('projection');
      return projection;
    },
    async readPinned(selected,signal){
      assert.equal(signal,context.signal);
      reads.push('storage');
      assert.deepEqual(selected,{...locator,objectKey,objectVersion:image.objectVersion,nativeVersion:image.nativeVersion,
        kind:'avatar',mime:'image/png',size:png.length,sha256:digest});
      return png;
    },
  });
  assert.deepEqual(reads,['projection','storage','projection']);
  assert.equal(response.status,200);
  assert.deepEqual(Buffer.from(response.body),png);
  assert.equal(response.headers['Content-Type'],'image/png');
  assert.equal(response.headers['Cache-Control'],'no-store');
});

test('unexpected peer, headers, request shape, or image identity never reach Storage',async()=>{
  const {locator,projection,request,context,image}=fixture();
  const blocked=()=>assert.fail('unapproved read');
  for(const input of [
    {url:'/bytes?search=a'}, {method:'GET'}, {headers:['Cookie','should-not-forward']},
    {headers:['Authorization','Bearer rejected']}, {headers:['Host',authority]},
    {input:{...locator,objectKey:'untrusted'}},{raw:' '.repeat(641)},
  ]){
    const response=await handleOwnerPublicMedia(request(input),{...context,readProjection:blocked,readPinned:blocked});
    assert.equal(response.status,404);
  }
  assert.equal((await handleOwnerPublicMedia(request(),{...context,peerFingerprint:undefined,
    readProjection:blocked,readPinned:blocked})).status,404);
  for(const lookup of [
    {...locator,assetId:randomUUID()}, {...locator,version:randomUUID()}, {...locator,siteId:randomUUID()},
    {...locator,referenceId:randomUUID()}, {...locator,snapshotId:randomUUID()}, {...locator,publicationRevision:1},
    {...locator,hostname:'other-owner.sites.example-cv.com'},
  ]){
    assert.equal((await handleOwnerPublicMedia(request({input:lookup}),{...context,
      readProjection:()=>projection,readPinned:blocked})).status,404);
  }
  const projectSlot='project:'+randomUUID();
  for(const row of [
    {...projection,references:[...projection.references,...projection.references]},
    {...projection,references:[{slot:'pdf-zh',referenceId:locator.referenceId}]},
    {...projection,snapshot:{material:{files:[]}}},
    {...projection,references:[{slot:projectSlot,referenceId:locator.referenceId}],
      snapshot:{material:{appearance:{hidden:['projects']},files:[{...image,kind:'image',slot:projectSlot}]}}},
  ]){
    assert.equal((await handleOwnerPublicMedia(request(),{...context,readProjection:()=>row,readPinned:blocked})).status,404);
  }
});

test('corrupt bytes, a withdrawn release and loss of Storage evidence yield no response bytes',async()=>{
  const {projection,image,request,context}=fixture();
  const corrupt=Buffer.from(png);
  corrupt[corrupt.length-1]^=1;
  assert.equal((await handleOwnerPublicMedia(request(),{...context,readProjection:()=>projection,readPinned:()=>corrupt})).status,404);
  for(const onSecondRead of [null,{...projection,snapshot:{material:{files:[{...image,objectVersion:randomUUID()}]}}}]){
    let reads=0;
    const response=await handleOwnerPublicMedia(request(),{...context,
      readProjection:()=>reads++===0?projection:onSecondRead,readPinned:()=>png});
    assert.equal(response.status,404);
    assert.equal(response.body,undefined);
  }
  assert.equal((await handleOwnerPublicMedia(request(),{...context,readProjection:()=>projection,
    readPinned:()=>{throw Error('WITNESS_MISSING');},
  })).status,503);
  await assert.rejects(startOwnerPublicMediaService(),/PUBLIC_MEDIA_NOT_CONFIGURED/);
});

test('the hosted reader uses the fixed endpoint, an independently observed GET and the selected version',async()=>{
  const {locator,image,projection,request,context,objectKey}=fixture();
  const uid=randomUUID(),sid=randomUUID(),id=randomUUID(),requestId=randomUUID();
  const events=[];
  let witnessedVersion=image.nativeVersion;
  const readPinned=createOwnerPublicMediaStorage({publishableKey:'sb_publishable_fixture',
    async leaseVersion(selected,signal){
      assert.equal(selected.objectKey,objectKey);
      assert.equal(selected.nativeVersion,image.nativeVersion);
      assert.equal(signal,context.signal);
      events.push('permit');
      return {uid,sid,id,objectKey,role:'authenticated',withCredential:callback=>callback('synthetic-private-token')};
    },
    async fetcher(url,init){
      events.push('storage');
      assert.equal(url,'https://'+TARGET+'.supabase.co/storage/v1/object/authenticated/'+ASSET_BUCKET+'/'+objectKey+'?versionId='+locator.version);
      assert.equal(init.method,'GET');
      assert.equal(init.redirect,'error');
      assert.equal(init.headers.get('Authorization'),'Bearer synthetic-private-token');
      assert.equal(init.headers.get('Cache-Control'),'no-store');
      return new Response(png,{headers:{'Content-Type':'image/png','Content-Length':String(png.length),'sb-request-id':requestId}});
    },
    async observe(details){
      events.push('witness');
      assert.deepEqual(details,{requestId,operation:'read',objectKey,nativeVersion:image.nativeVersion,leaseId:id,signal:context.signal});
      return {requestId,operation:'read',objectKey,bucket:ASSET_BUCKET,nativeVersion:witnessedVersion,leaseId:id,uid,sid,
        role:'authenticated',sessionUser:'supabase_storage_admin',effectiveRole:'authenticated',noCache:true};
    },
  });
  const readProjection=()=>{events.push('projection');return projection;};
  assert.equal((await handleOwnerPublicMedia(request(),{...context,readProjection,readPinned})).status,200);
  witnessedVersion=randomUUID();
  assert.equal((await handleOwnerPublicMedia(request(),{...context,readProjection,readPinned})).status,503);
  assert.deepEqual(events,['projection','permit','storage','witness','projection','projection','permit','storage','witness']);
});
