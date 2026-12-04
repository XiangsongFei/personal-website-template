import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {TARGET} from '../lib/config.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {textSections} from '../lib/editor/resume-text.ts';
import {j6OwnerPath} from '../lib/publication/j6-release-contract.ts';
import {handleOwnerPublicMedia} from '../lib/publication/owner-public-media.node.mjs';
import {ownerReleaseFileOrigin,ownerReleaseProjectionOrigin,ownerReleaseRpcOrigin,ownerReleaseRoutine,readReleaseCall}
  from '../lib/publication/owner-site-release-contract.ts';
import {ownerDraftTextOrigin} from '../lib/site/owner-text-contract.ts';
import {sampleText} from '../scripts/s47/full-text.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {fixturePng} from './fixtures/private-assets.mjs';
import {runtime} from './runtime.mjs';

const origin='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';
const host='ordinary-alice.sites.example-cv.com';
const publicOrigin='https://'+host;
const hash=value=>createHash('sha256').update(value).digest('hex');
const fixturePin=Array(32).fill('AB').join(':');

async function fixture(t,enabled){
  const auth=await realAuthority({url:authOrigin});
  const sites=new Map([[auth.ids.A,randomUUID()],[auth.ids.B,randomUUID()]]);
  const siteId=sites.get(auth.ids.A);
  const image={slot:'avatar',kind:'avatar',assetId:randomUUID(),objectVersion:randomUUID(),nativeVersion:randomUUID(),
    size:fixturePng.length,sha256:hash(fixturePng),displayName:'image.png'};
  const referenceId=randomUUID();
  const sections=Object.fromEntries(textSections.map(section=>[section,sampleText(section)]));
  const snapshot={
    basis:{siteId,introduction:1,sections:Object.fromEntries(textSections.map(section=>[section,1])),
      appearance:0,methodPairs:0,files:1},
    material:{introduction:{schema_version:1,entries:[{id:randomUUID(),position:0,translations:{en:'Published fixture'}}]},
      sections,appearance:null,methodPairs:[],files:[image]},
  };
  let live={revision:0,snapshotId:null,sourceVersionId:null};
  const receipts=new Map();
  const calls={owner:0,public:0,media:0};
  let staleStatus=false,tamperMedia=false;
  function projection(hostname){
    if(hostname!==host||!live.snapshotId)return null;
    return {origin:publicOrigin,siteId,snapshotId:live.snapshotId,publicationRevision:live.revision,
      snapshot,references:[{slot:image.slot,referenceId}]};
  }
  const mf=runtime({
    bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
      USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
      USERS_INTRODUCTION_MODE:'owner-v1',USERS_J5_METADATA_MODE:'owner-v1',
      ...(enabled?{USERS_J6_OWNER_MODE:'owner-v1',USERS_PUBLICATION_PUBLIC_MODE:'owner-v1'}:{})},
    outboundService:request=>auth.fetch(request),
    serviceBindings:{
      async USERS_OWNER_DRAFT_TEXT_RPC(request){
        assert.equal(request.url,ownerDraftTextOrigin+'/rpc/get_my_site');
        const target=sites.get(auth.principal(request)?.id);
        assert.ok(target);
        return Response.json({schema_version:1,site:{id:target,draft_revision:1},capabilities:{read:true,edit:false,publish:false}});
      },
      USERS_OWNER_DRAFT_METADATA_RPC(){
        assert.fail('Release must use the dedicated gateway');
      },
      async USERS_OWNER_RELEASE_RPC(request){
        calls.owner++;
        assert.equal(request.url,ownerReleaseRpcOrigin+'/rpc/'+ownerReleaseRoutine);
        assert.equal(request.headers.get('cookie'),null);
        const current=auth.principal(request);
        const {target,view,command}=readReleaseCall(await request.json());
        if(target!==sites.get(current?.id)||target!==siteId)return Response.json({code:'42501'},{status:403});
        if(view==='status')return Response.json({siteId,...live,verifiedOrigin:staleStatus?'https://ordinary-alice.sites.example.test':publicOrigin});
        const key=current.sid+command.requestId;
        if(receipts.has(key))return Response.json(receipts.get(key));
        if(view==='receipt')return Response.json({state:'unknown'});
        if(command.publicationRevision!==live.revision)return Response.json({code:'PT409'},{status:409});
        const pointer={snapshotId:command.action==='withdraw'?null:randomUUID(),revision:live.revision+1};
        const response={state:'confirmed',receipt:{site_id:siteId,requestId:command.requestId,pointer,changed:true,
          digest:hash(JSON.stringify(command))}};
        receipts.set(key,response);
        live={...pointer,sourceVersionId:command.sourceVersionId};
        return Response.json(response);
      },
      async USERS_OWNER_RELEASE_PUBLIC(request){
        calls.public++;
        assert.equal(request.url,ownerReleaseProjectionOrigin+'/current');
        assert.equal(request.headers.get('authorization'),null);
        assert.equal(request.headers.get('cookie'),null);
        assert.equal(request.headers.get('range'),null);
        assert.equal(request.headers.get('if-none-match'),null);
        const body=await request.json();
        assert.deepEqual(Object.keys(body),['hostname']);
        const output=projection(body.hostname);
        return output?Response.json(output):new Response(null,{status:404});
      },
      async USERS_OWNER_RELEASE_PUBLIC_FILE(request){
        calls.media++;
        assert.equal(request.url,ownerReleaseFileOrigin+'/bytes');
        assert.equal(request.headers.get('authorization'),null);
        assert.equal(request.headers.get('cookie'),null);
        const address=new URL(request.url);
        const nativeRequest=Object.assign(Readable.from([Buffer.from(await request.arrayBuffer())]),{
          method:request.method,url:address.pathname+address.search,complete:true,
          rawHeaders:[...request.headers].flat(),
        });
        const reply=await handleOwnerPublicMedia(nativeRequest,{readProjection:projection,signal:request.signal,
          peerFingerprint:fixturePin,trustedFingerprint:fixturePin,
          readPinned(selected){
            assert.equal(selected.nativeVersion,image.nativeVersion);
            assert.equal(selected.objectVersion,image.objectVersion);
            const bytes=Buffer.from(fixturePng);
            if(tamperMedia)bytes[bytes.length-1]^=1;
            return bytes;
          },
        });
        return new Response(reply.body,{status:reply.status,headers:reply.headers});
      },
    },
  });
  t.after(()=>mf.dispose());
  return {mf,siteId,calls,setStaleStatus:()=>{staleStatus=true;},alterBytes:()=>{tamperMedia=true;}};
}

async function login(mf,user){
  const response=await mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const page=await mf.dispatchFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=page.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

function owner(mf,actor,subpath='',body){
  return mf.dispatchFetch(origin+j6OwnerPath+subpath,{method:body?'POST':'GET',
    headers:{Cookie:actor.cookie,[workspaceScopeHeader]:actor.scope,
      ...(body?{Origin:origin,'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
}

test('ordinary release bindings cannot activate the owner or visitor routes by themselves',async t=>{
  const f=await fixture(t,false),actor=await login(f.mf,'a');
  assert.equal((await owner(f.mf,actor)).status,404);
  assert.equal((await f.mf.dispatchFetch(publicOrigin+'/')).status,421);
  assert.deepEqual(f.calls,{owner:0,public:0,media:0});
});

test('ordinary publish and withdraw stay scoped and recheck public pointers and exact file bytes',async t=>{
  const f=await fixture(t,true);
  const {mf,siteId}=f;
  const [alice,bob]=await Promise.all([login(mf,'a'),login(mf,'b')]);
  const visit=(path='/',address=publicOrigin,html=false)=>mf.dispatchFetch(address+path,
    {headers:{Authorization:'Bearer untrusted',Cookie:'synthetic=outside',Range:'bytes=0-8',
      'If-None-Match':'"before"',...(html?{Accept:'text/html'}:{})}});
  assert.equal((await visit()).status,404);
  assert.equal((await visit('/','https://ordinary-alice.sites.example.test')).status,421);
  const publish={siteId,action:'publish',requestId:randomUUID(),publicationRevision:0,sourceVersionId:randomUUID()};
  assert.equal((await owner(mf,bob,'',publish)).status,403);
  assert.equal((await owner(mf,{...bob,scope:alice.scope})).status,409);
  assert.deepEqual(await (await owner(mf,alice,'/receipt',publish)).json(),{state:'unknown'});
  const committed=await owner(mf,alice,'',publish);
  assert.equal(committed.status,200,await committed.clone().text());
  const receipt=await committed.json();
  assert.deepEqual(await (await owner(mf,alice,'/receipt',publish)).json(),receipt);
  assert.equal((await (await owner(mf,alice)).json()).verifiedOrigin,publicOrigin);
  const view=await visit();
  assert.equal(view.status,200);
  assert.equal(view.headers.get('Cache-Control'),'no-store');
  const projection=await view.json();
  assert.equal(projection.publicationRevision,1);
  const en=await visit('/en',publicOrigin,true);
  assert.equal(en.headers.get('content-language'),'en');
  assert.match(await en.text(),/Published fixture/);
  assert.equal(projection.files.length,1);
  const path=projection.files[0].url;
  const image=await visit(path);
  assert.equal(image.status,200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),fixturePng);
  f.alterBytes();
  assert.equal((await visit(path)).status,404);
  assert.equal((await visit(path,'https://ordinary-bob.sites.example-cv.com')).status,404);
  const withdraw={...publish,action:'withdraw',sourceVersionId:null,requestId:randomUUID(),publicationRevision:1};
  assert.equal((await owner(mf,alice,'',withdraw)).status,200);
  const lastMediaCount=f.calls.media;
  assert.equal((await visit(path)).status,404);
  assert.equal((await visit()).status,404);
  assert.equal(f.calls.media,lastMediaCount);
  f.setStaleStatus();
  assert.equal((await owner(mf,alice)).status,503);
});
