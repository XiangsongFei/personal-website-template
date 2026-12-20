import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createOrdinaryNativeUpload} from '../lib/assets/owner-upload-admission.node.mjs';
import {uploadAdmissionRoutine} from '../lib/assets/owner-upload-admission-contract.ts';
import {ownerCatalogOrigin} from '../lib/assets/owner-catalog-contract.ts';
import {ownerReferenceOrigin} from '../lib/assets/owner-reference-contract.ts';
import {ownerUploadCapabilitiesPath,ownerUploadOrigin} from '../lib/assets/owner-upload-contract.ts';
import {ownerFixedAsset} from '../worker/owner-fixed-assets.ts';
import {expectedAssetSha256Header} from '../lib/assets/contract.ts';
import {BusinessError} from '../lib/business/protocol.mjs';
import {TARGET} from '../lib/config.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {fixturePdf,fixturePng} from './fixtures/private-assets.mjs';
import {runtime} from './runtime.mjs';

const app='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';
const files='/api/files';

async function setup(t,enabled=true){
  const auth=await realAuthority({url:authOrigin});
  const sites=new Map([[auth.ids.A,randomUUID()],[auth.ids.B,randomUUID()]]);
  const records=new Map(),objects=new Map(),calls=[];
  let writeCount=0,pdfAdmitted=true,loseAfterCommit=false,mismatchCapabilities=false;
  const pdf=Buffer.from(await fixturePdf());
  const adapter=createOrdinaryNativeUpload({
    authority(request){
      assert.equal(request.headers.get('cookie'),null);
      const actor=auth.principal(request);
      if(!actor)throw new BusinessError('BUSINESS_DENIED',403);
      return {uid:actor.id,sid:actor.sid,siteId:sites.get(actor.id),grantId:actor.sid};
    },
    callAdmission(actor,routine,{action,args}){
      assert.equal(routine,uploadAdmissionRoutine);
      if(action==='status')
        return {siteId:mismatchCapabilities?sites.get(auth.ids.B):actor.siteId,png:true,pdf:pdfAdmitted};
      const key=actor.sid+args.requestId;
      const prior=records.get(key);
      if(action==='receipt')return prior?.receipt??{requestId:args.requestId,state:'unknown'};
      assert.equal(action,'prepare');
      if(prior){
        if(prior.fingerprint!==args.fingerprint)throw new BusinessError('ASSET_CONFLICT',409);
        return {receipt:prior.receipt};
      }
      const id=randomUUID(),objectVersion=randomUUID();
      records.set(key,{fingerprint:args.fingerprint,receipt:{requestId:args.requestId,state:'pending',assetId:id}});
      return {claim:{id,siteId:actor.siteId,objectVersion,requestId:args.requestId,kind:args.kind,size:args.size,sha256:args.digest}};
    },
    sealReady(actor,claim,proof){
      assert.equal(proof.verified,true);
      const key=actor.sid+claim.requestId;
      const receipt={requestId:claim.requestId,state:'ready',assetId:claim.id};
      records.get(key).receipt=receipt;
      objects.set(claim.id,{version:1,uid:actor.uid,sessionId:actor.sid,siteId:actor.siteId,assetId:claim.id,
        kind:claim.kind,size:claim.size,sha256:claim.sha256,objectVersion:claim.objectVersion,nativeVersion:randomUUID()});
      return receipt;
    },
    transport:{writeAndVerify(actor,claim,{bytes,png}){
      assert.equal(claim.siteId,actor.siteId);
      assert.deepEqual(Buffer.from(bytes),claim.kind==='avatar'||claim.kind==='image'?fixturePng:pdf);
      assert.equal(Boolean(png),claim.kind==='avatar'||claim.kind==='image');
      writeCount++;
      return {verified:true};
    }},
  });
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:app,
      USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
      USERS_OWNER_FILE_CATALOG_MODE:'owner-read-v1',USERS_OWNER_FILE_REFERENCE_MODE:'owner-v1',
      USERS_PRIVATE_ASSET_CONTENT_MODE:'owner-version',...(enabled?{USERS_OWNER_FILE_UPLOAD_MODE:'native-v1'}:{})},
    outboundService:request=>auth.fetch(request),
    serviceBindings:{
      USERS_PRIVATE_ASSET_CONTENT(request){
        const id=new URL(request.url).pathname.split('/')[3];
        return ownerFixedAsset(request,{USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,
          USERS_OWNER_FIXED_ASSET_REPOSITORY:{async fetch(_url,init){
            const actor=auth.principal(new Request(app,{headers:init.headers}));
            const row=objects.get(id),args=JSON.parse(init.body);
            if(!actor||!row||row.uid!==actor.id||row.sessionId!==actor.sid)return new Response(null,{status:403});
            assert.equal(args.asset_key,row.assetId);
            assert.equal(args.expected_sha256,row.sha256);
            return Response.json(row);
          }}},async url=>{
          const row=objects.get(id),target=new URL(url);
          assert.equal(target.searchParams.get('versionId'),row.nativeVersion);
          assert(target.pathname.includes(row.objectVersion));
          return row.kind==='avatar'?new Response(fixturePng,{headers:{'Content-Type':'image/png'}}):
            new Response(pdf,{headers:{'Content-Type':'application/pdf'}});
        });
      },
      async USERS_OWNER_FILE_CATALOG_RPC(request){
        assert.equal(request.url,ownerCatalogOrigin+'/rpc/owner_file_catalog');
        const actor=auth.principal(request);
        assert.ok(actor);
        return Response.json({siteId:sites.get(actor.id),revision:0,files:[],references:{},projectIds:[],
          capabilities:{png:false,pdf:false,reference:false}});
      },
      async USERS_OWNER_FILE_REFERENCE_RPC(request){
        assert.equal(request.url,ownerReferenceOrigin+'/rpc/owner_file_reference');
        const actor=auth.principal(request);
        assert.ok(actor);
        const {action,args}=await request.json();
        if(action==='status')return Response.json({enabled:true});
        assert.equal(action,'receipt');
        const value=args.requestId===referenceId?{requestId:referenceId,state:'ready',revision:1}:
          {requestId:args.requestId,state:'unknown'};
        return Response.json(value);
      },
      async USERS_OWNER_FILE_UPLOAD(request){
        assert.equal(new URL(request.url).origin,ownerUploadOrigin);
        const path=new URL(request.url).pathname;
        calls.push({path,method:request.method});
        const reply=await adapter(request);
        if(loseAfterCommit&&path===files+'/upload'&&reply.ok){loseAfterCommit=false;return new Response(null,{status:503});}
        return reply;
      },
    }});
  const referenceId=randomUUID();
  t.after(()=>mf.dispose());
  return {mf,pdf,calls,objects,referenceId,writes:()=>writeCount,setPdf:value=>{pdfAdmitted=value;},
    loseOne:()=>{loseAfterCommit=true;},makeCapabilitiesMismatched:()=>{mismatchCapabilities=true;}};
}

async function login(mf,user){
  const response=await mf.dispatchFetch(app+'/api/account/login',{method:'POST',
    headers:{Origin:app,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const head=await mf.dispatchFetch(app+'/dashboard/files',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=head.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

function fetchFiles(mf,actor,path='',options){
  const body=options?.body;
  return mf.dispatchFetch(app+files+path,{method:body?'POST':'GET',
    headers:{Cookie:actor.cookie,[workspaceScopeHeader]:actor.scope,...body?{Origin:options.origin??app,
      'Content-Type':options.mime??'image/png','X-Asset-Name':encodeURIComponent(options.name??'fixture.png'),
      'X-Asset-Kind':options.kind??'avatar','X-Request-Id':options.key}:{}},...(body?{body}:{})});
}

test('native upload stays closed with a binding alone',async t=>{
  const f=await setup(t,false),alice=await login(f.mf,'a');
  const catalog=await (await fetchFiles(f.mf,alice)).json();
  assert.deepEqual(catalog.capabilities,{png:false,pdf:false,reference:true});
  assert.equal((await fetchFiles(f.mf,alice,'/upload',{body:fixturePng,key:randomUUID()})).status,404);
  assert.deepEqual(f.calls,[]);
});

test('upload gates and receipts use the same account and no replacement write on uncertain response',async t=>{
  const f=await setup(t);
  const [alice,bob]=await Promise.all([login(f.mf,'a'),login(f.mf,'b')]);
  const caps=await (await fetchFiles(f.mf,alice)).json();
  assert.deepEqual(caps.capabilities,{png:true,pdf:true,reference:true});
  assert.equal((await fetchFiles(f.mf,alice,ownerUploadCapabilitiesPath.slice(files.length))).status,404);
  const requestId=randomUUID();
  const command={body:fixturePng,key:requestId};
  assert.equal((await fetchFiles(f.mf,{...bob,scope:alice.scope},'/upload',command)).status,409);
  assert.equal((await fetchFiles(f.mf,alice,'/upload',{...command,origin:'https://bad.invalid'})).status,403);
  assert.equal(f.writes(),0);
  f.loseOne();
  const lost=await fetchFiles(f.mf,alice,'/upload',command);
  assert.equal(lost.status,503);
  assert.deepEqual(await lost.json(),{state:'unknown',requestId});
  assert.equal(f.writes(),1);
  assert.deepEqual(await (await fetchFiles(f.mf,bob,'/operations/'+requestId)).json(),{state:'unknown',requestId});
  const recovered=await (await fetchFiles(f.mf,alice,'/operations/'+requestId)).json();
  assert.equal(recovered.state,'ready');
  assert.equal(recovered.requestId,requestId);
  assert.deepEqual(await (await fetchFiles(f.mf,alice,'/upload',command)).json(),recovered);
  assert.equal((await fetchFiles(f.mf,alice,'/upload',{...command,name:'changed.png'})).status,409);
  assert.equal(f.writes(),1);
  const count=f.calls.length;
  assert.equal((await (await fetchFiles(f.mf,alice,'/operations/'+f.referenceId)).json()).revision,1);
  assert.equal(f.calls.length,count);
  f.setPdf(false);
  assert.equal((await (await fetchFiles(f.mf,alice)).json()).capabilities.pdf,false);
  const pdfCommand={key:randomUUID(),body:f.pdf,name:'synthetic.pdf',mime:'application/pdf',kind:'pdf-en'};
  assert.equal((await fetchFiles(f.mf,alice,'/upload',pdfCommand)).status,503);
  assert.equal(f.writes(),1);
  f.setPdf(true);
  const accepted=await fetchFiles(f.mf,alice,'/upload',pdfCommand);
  assert.equal(accepted.status,200,await accepted.clone().text());
  assert.equal(f.writes(),2);
  f.makeCapabilitiesMismatched();
  assert.deepEqual((await (await fetchFiles(f.mf,alice)).json()).capabilities,{png:false,pdf:false,reference:true});
});


test('ordinary accounts use the exact Owner route for PNG/PDF across upload, catalog admission and pinned read',async t=>{
  const f=await setup(t),alice=await login(f.mf,'a'),bob=await login(f.mf,'b');
  for(const [kind,mime,body,name] of [['avatar','image/png',fixturePng,'test.png'],['pdf-en','application/pdf',f.pdf,'test.pdf']]){
    const submitted=await fetchFiles(f.mf,alice,'/upload',{key:randomUUID(),kind,mime,body,name});
    assert.equal(submitted.status,200,await submitted.clone().text());
    const receipt=await submitted.json(),row=f.objects.get(receipt.assetId);
    const read=actor=>f.mf.dispatchFetch(app+files+'/'+receipt.assetId+'/content',{headers:{Cookie:actor.cookie,
      [workspaceScopeHeader]:actor.scope,[expectedAssetSha256Header]:row.sha256,
      'x-asset-expected-native-version':row.nativeVersion,'x-asset-expected-object-version':row.objectVersion}});
    const result=await read(alice);
    assert.equal(result.status,200,await result.clone().text());
    assert.equal(result.headers.get('content-type'),mime);
    assert.equal(result.headers.get('x-asset-native-version'),row.nativeVersion);
    assert.equal(result.headers.get('x-asset-object-version'),row.objectVersion);
    assert.deepEqual(Buffer.from(await result.arrayBuffer()),body);
    if(kind==='pdf-en')assert.match(result.headers.get('Content-Disposition'),/^attachment/);
    assert.equal((await read(bob)).status,403);
  }
  assert.equal(f.writes(),2);
  const rejected=body=>fetchFiles(f.mf,alice,'/upload',{key:randomUUID(),...body});
  assert.equal((await rejected({kind:'attachment',mime:'text/plain',body:'data',name:'arbitrary.txt'})).status,400);
  f.makeCapabilitiesMismatched();
  const count=f.calls.filter(call=>call.method==='POST').length;
  assert.equal((await rejected({body:fixturePng})).status,503);
  assert.equal(f.calls.filter(call=>call.method==='POST').length,count,'mismatched Owner scope never dispatches a write');
  assert.equal(f.writes(),2);
});
