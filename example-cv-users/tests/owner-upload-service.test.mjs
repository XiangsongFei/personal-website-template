import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {fixturePng} from './fixtures/private-assets.mjs';
import {TARGET} from '../lib/config.ts';
import {ASSET_BUCKET} from '../lib/business/asset-protocol.mjs';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {createIdentityAdapter} from '../lib/business/identity.mjs';
import {createOwnerUploadService,handleOwnerUploadRequest,startOwnerUploadService}
  from '../lib/assets/owner-upload-service.node.mjs';
import {ownerUploadCapabilitiesPath,ownerUploadOrigin} from '../lib/assets/owner-upload-contract.ts';

const projectOrigin='https://'+TARGET+'.supabase.co';
const issuer=projectOrigin+'/auth/v1';
const fingerprint=Array(32).fill('AB').join(':');
const credential='valid.fixture.jwt';

function fixture({loseFirstSeal=false,wrongWitness=false,wrongScope=false}={}){
  const uid=randomUUID(),sid=randomUUID(),writerUid=randomUUID(),writerSid=randomUUID();
  const siteId=randomUUID(),grantId=randomUUID(),assetId=randomUUID(),objectVersion=randomUUID(),nativeVersion=randomUUID();
  const createTrace=randomUUID(),verifyTrace=randomUUID(),createLease=randomUUID(),verifyLease=randomUUID();
  const requestId=randomUUID();
  const objKey=[siteId,assetId,objectVersion+'.png'].join('/');
  const scope={uid,sid,siteId,grantId};
  const binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin:ownerUploadOrigin,
    registrarHost:'registrar.internal.example-cv.com'});
  const identity=createIdentityAdapter({issuer,auth:{
    async getClaims(token){
      assert.equal(token,credential);
      return {data:{claims:{iss:issuer,sub:uid,session_id:sid,aud:'authenticated',role:'authenticated',
        exp:Math.floor(Date.now()/1000)+60,is_anonymous:false,amr:[{method:'password'}]}}};
    },
    async getUser(){return {data:{user:{id:uid,is_anonymous:false,email_confirmed_at:'2026-01-01T00:00:00Z'}}};},
  }});
  const events=[];
  let claim,proof,ready;
  const pending={state:'pending',assetId,requestId};
  const status=()=>({siteId,png:true,pdf:false});
  const handle=createOwnerUploadService({enabled:true,binding,identity,publishableKey:'sb_publishable_fixture',
    openUnixRequest(options,send){
      const req=new EventEmitter();
      req.end=raw=>{
        assert.equal(options.headers.authorization,'Bearer '+credential);
        assert.equal(options.headers['Content-Profile'],'site_api');
        const {action,args}=JSON.parse(raw);
        events.push(action);
        let value;
        if(options.path==='/rpc/owner_upload_completion'){
          if(action==='scope')value=wrongScope?{...scope,sid:randomUUID()}:scope;
          else {
            assert.equal(action,'seal');
            assert.equal(args.requestId,requestId);
            if(loseFirstSeal){
              assert.ok(proof);
              loseFirstSeal=false;
              req.emit('error',Error('fixture lost the seal request after the verifier committed'));
              return;
            }
            if(proof)ready={...pending,state:'ready'};
            value=ready??pending;
          }
        }else{
          assert.equal(options.path,'/rpc/owner_upload_admission');
          if(action==='status')value=status();
          else {
            assert.equal(args.requestId,requestId);
            if(action==='receipt')value=claim?(ready??pending):{requestId,state:'unknown'};
            else{
              assert.equal(action,'prepare');
              if(claim)value={receipt:ready??pending};
              else {
                claim={id:assetId,siteId,requestId,objectVersion,kind:args.kind,size:args.size,sha256:args.digest};
                value={claim};
              }
            }
          }
        }
        const reply=Readable.from([Buffer.from(JSON.stringify(value))]);
        Object.assign(reply,{complete:true,statusCode:200,headers:{'content-type':'application/json'}});
        send(reply);
      };
      return req;
    },
    async lease(input){
      assert.equal(input.objectKey,objKey);
      const creating=input.operation==='create';
      if(!creating)assert.equal(input.sourceProof.requestId,createTrace);
      return {id:creating?createLease:verifyLease,uid:writerUid,sid:writerSid,objectKey:objKey,role:'authenticated',
        withCredential:callback=>callback('fixture-storage-token')};
    },
    async fetcher(url,init){
      const creating=init.method==='POST';
      events.push(creating?'storage-create':'storage-verify');
      assert.equal(url,projectOrigin+'/storage/v1/object/'+(creating?'':'authenticated/')+ASSET_BUCKET+'/'+objKey+
        (creating?'':'?versionId='+nativeVersion));
      assert.equal(init.headers.get('authorization'),'Bearer fixture-storage-token');
      if(creating)assert.deepEqual(Buffer.from(init.body),fixturePng);
      return new Response(creating?null:fixturePng,{status:creating?201:200,headers:{
        'content-type':'image/png','content-length':String(fixturePng.length),'sb-request-id':creating?createTrace:verifyTrace,
      }});
    },
    async observe(context){
      const creating=context.operation==='create';
      assert.equal(context.requestId,creating?createTrace:verifyTrace);
      assert.equal(context.leaseId,creating?createLease:verifyLease);
      return {...context,uid:writerUid,sid:writerSid,bucket:ASSET_BUCKET,sessionUser:'supabase_storage_admin',
        role:'authenticated',effectiveRole:'authenticated',allowed:true,nativeVersion,noCache:!creating,
        committed:creating&&!wrongWitness,registryRole:'ecv_s49_storage_service',committedXid:'12345'};
    },
    async executeVerifier(sql,args){
      events.push('record');
      assert.match(sql,/^SELECT site_private\.record_owner_upload_observation\(/);
      assert.deepEqual(args.slice(0,-1),[siteId,requestId,assetId,objectVersion,nativeVersion,createTrace,verifyTrace,claim.size,claim.sha256]);
      assert.match(args.at(-1),/^[a-f0-9]{64}$/);
      proof=args;
      return [{recorded:true}];
    },
  });
  const bearerHeaders={'authorization':'Bearer '+credential};
  const upload=()=>handle(new Request(ownerUploadOrigin+'/api/files/upload',{method:'POST',headers:{...bearerHeaders,
    'content-type':'image/png','x-asset-kind':'avatar','x-asset-name':'Photo.png','x-request-id':requestId},body:fixturePng}));
  const receipt=()=>handle(new Request(ownerUploadOrigin+'/api/files/operations/'+requestId,{headers:bearerHeaders}));
  return {siteId,assetId,requestId,handle,upload,receipt,events,status,bearerHeaders};
}

test('native Owner upload completes once and reconciles the original proof after interruption',async()=>{
  const f=fixture({loseFirstSeal:true});
  const status=await f.handle(new Request(ownerUploadOrigin+ownerUploadCapabilitiesPath,{headers:f.bearerHeaders}));
  assert.deepEqual(await status.json(),f.status());
  const first=await f.upload();
  assert.equal(first.status,503);
  assert.deepEqual(await first.json(),{requestId:f.requestId,state:'unknown'});
  const expected={requestId:f.requestId,assetId:f.assetId,state:'ready'};
  assert.deepEqual(await (await f.receipt()).json(),expected);
  assert.deepEqual(await (await f.upload()).json(),expected);
  assert.deepEqual(f.events.filter(event=>event.startsWith('storage')||event==='record'),['storage-create','storage-verify','record']);
});

test('without an independently committed native write, no original operation can be sealed',async()=>{
  const f=fixture({wrongWitness:true});
  assert.equal((await f.upload()).status,503);
  assert.deepEqual(await (await f.receipt()).json(),{requestId:f.requestId,assetId:f.assetId,state:'pending'});
  assert.equal((await f.upload()).status,200);
  assert.deepEqual(f.events.filter(event=>event.startsWith('storage')||event==='record'),['storage-create','storage-verify']);
  const bad=fixture({wrongScope:true});
  assert.equal((await bad.upload()).status,403);
  assert.deepEqual(bad.events,['scope']);
});

test('upload receiver rejects unpinned or malformed requests before native authentication',async()=>{
  const f=fixture();
  const request=extra=>Object.assign(Readable.from([]),{complete:true,method:'GET',url:ownerUploadCapabilitiesPath,
    rawHeaders:['Host',new URL(ownerUploadOrigin).host,'Authorization','Bearer '+credential,...extra]});
  const context={peerFingerprint:fingerprint,trustedFingerprint:fingerprint,handle:f.handle,signal:new AbortController().signal};
  assert.equal((await handleOwnerUploadRequest(request([]),{...context,peerFingerprint:undefined})).status,403);
  assert.equal((await handleOwnerUploadRequest(request(['Cookie','not-allowed']),context)).status,403);
  assert.deepEqual(f.events,[]);
  assert.equal((await handleOwnerUploadRequest(request([]),context)).status,200);
  assert.deepEqual(f.events,['scope','status']);
  await assert.rejects(startOwnerUploadService(),/NOT_CONFIGURED/);
});
