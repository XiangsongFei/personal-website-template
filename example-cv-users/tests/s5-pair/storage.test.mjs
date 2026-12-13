import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {ASSET_BUCKET} from '../../lib/business/asset-protocol.mjs';
import {createNativeAssetStorage} from '../../lib/assets/native-storage.node.mjs';
import {uploadLoader} from '../../scripts/s5/pair/services.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';
import {pair} from './fixture.mjs';

function upload(mode){
  const {scope,actor,admission,file}=pair();
  const uid=id(),sid=id(),events=[];
  const role={effectiveRole:'authenticated',sessionUser:'supabase_storage_admin'};
  const factory=uploadLoader(scope,{Client:class{},createBusinessBinding:()=>assert.fail('DB not in use'),
    readAdmission:async()=>admission,
    openUpload:async()=>({
      async issue(order){
        events.push(order.operation);
        assert.equal(order.uid,actor.uid);
        if(order.operation==='verify')assert.ok(order.createRequestId);
        return {...order,id:id(),uid,sid,role:'authenticated',expiresAt:scope.until,
          withCredential:send=>{
            if(mode==='duringCallback')admission.active=false;
            return send('fixture-only');
          }};
      },
      async witness(input){
        if(mode==='expired')admission.active=false;
        return {...input,uid,sid,...role,role:'authenticated',bucket:ASSET_BUCKET,allowed:true,
          committed:mode!=='uncommitted',committedXid:'123',registryRole:'ecv_s49_storage_service',
          nativeVersion:mode==='changed'&&input.operation==='verify'?id():file.nativeVersion,noCache:true};
      },
    }),
  });
  const claim={id:file.assetId,siteId:actor.siteId,requestId:id(),objectVersion:file.objectVersion,
    kind:file.kind,sha256:file.sha256,size:file.size};
  async function run(){
    const provider=await (await factory()).loadStorageProvider();
    const authority=await provider.createUploadStorageBindings({credentialsDirectory:'/fixture'});
    const store=createNativeAssetStorage({...authority,publishableKey:'sb_publishable_test',
      storageOrigin:'https://storage.example.test',nativeRoles:{create:role,verify:role,read:role},
      async fetcher(url,init){
        const writing=init.method==='POST';
        if(writing){
          assert.equal(init.headers.get('x-upsert'),'false');
          assert.deepEqual(init.body,fixturePng);
        }else assert.equal(new URL(url).searchParams.get('versionId'),file.nativeVersion);
        return new Response(writing?null:fixturePng,{status:writing?201:200,headers:{
          'sb-request-id':id(),'content-type':'image/png','content-length':String(file.size)}});
      },
      proof({create,verify}){
        assert.notEqual(create.leaseId,verify.leaseId);
        assert.notEqual(create.requestId,verify.requestId);
        assert.equal(create.nativeVersion,verify.nativeVersion);
        events.push('proof');
      },
    });
    await store.writeAndVerify(actor,claim,{bytes:fixturePng},AbortSignal.timeout(3000));
  }
  return {run,claim,actor,events};
}

test('native upload provider binds distinct create and verify observations for the same pinned PNG',async()=>{
  const f=upload();
  await f.run();
  assert.deepEqual(f.events,['create','verify','proof']);
});

test('do not authorize an unrelated owner, a revoked admission, or a mismatched native witness',async()=>{
  const revoked=upload('duringCallback');
  await assert.rejects(revoked.run,/PILOT_SCOPE_UNAVAILABLE/);
  assert.deepEqual(revoked.events,['create']);
  const other=upload();
  other.actor.uid=id();
  await assert.rejects(other.run,/PILOT_SCOPE_UNAVAILABLE/);
  assert.deepEqual(other.events,[]);
  for(const mode of ['expired','uncommitted','changed']){
    const f=upload(mode);
    await assert.rejects(f.run,/NATIVE_STORAGE_UNPROVEN/);
    assert.deepEqual(f.events,mode==='changed'?['create','verify']:['create']);
  }
});
