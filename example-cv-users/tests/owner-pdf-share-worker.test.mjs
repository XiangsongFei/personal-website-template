import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {TARGET} from '../lib/config.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {createShareToken,ownerSharePath,recipientPdfPath,recipientSharePath,shareCommand,shareFingerprint,tokenDigest} from '../lib/pdf-share/contract.ts';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from './auth-fixture.mjs';
import {fixturePdf} from './fixtures/private-assets.mjs';
import {runtime} from './runtime.mjs';

const origin='https://admin.example-cv.com';
const authOrigin='https://'+TARGET+'.supabase.co';
const recipient='https://share.example-cv.com';
const ownerGateway='https://owner-pdf-share.internal.example-cv.com';
const recipientGateway='https://pdf-share-reader.internal.example-cv.com';

async function fixture(t,{owner=false,reader=false,recipientOrigin=recipient}={}){
  const auth=await realAuthority({url:authOrigin});
  const asset={id:randomUUID(),version:randomUUID(),name:'English résumé.pdf',language:'en'};
  const bytes=Buffer.from(await fixturePdf());
  const hash=createHash('sha256').update(bytes).digest('hex');
  let active;
  let tamper=false,stopAfterGet=false;
  const receipts=new Map(),activity=[];
  const mf=runtime({bindings:{USERS_MODE:'production',USERS_PROJECT_REF:TARGET,USERS_APP_ORIGIN:origin,
    USERS_SUPABASE_URL:authOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
    USERS_PDF_SHARE_ORIGIN:recipientOrigin,...(owner?{USERS_PDF_SHARE_MODE:'owner-v1'}:{}),
    ...(reader?{USERS_PDF_SHARE_RECIPIENT_MODE:'verified-v1'}:{})},
  outboundService:request=>auth.fetch(request),serviceBindings:{
    async USERS_OWNER_PDF_SHARE(request){
      const url=new URL(request.url);
      assert.equal(url.href,ownerGateway+'/rpc/owner_pdf_share');
      assert.equal(request.method,'POST');
      const {view_key:view,command_raw:raw,fingerprint_arg:fingerprint}=await request.json();
      assert.equal(request.headers.get('cookie'),null);
      const account=auth.principal(request);
      assert.ok(account);
      activity.push({operation:'owner',view});
      if(account.id!==auth.ids.A)return Response.json({code:'42501'},{status:403});
      if(view==='list')return Response.json({assets:[asset],shares:active?[active.share]:[]});
      const command=JSON.parse(raw);
      if(view==='receipt'){
        const saved=receipts.get(command.key);
        return Response.json(saved?.fingerprint===fingerprint?saved.result:{key:command.key,state:'unknown'});
      }
      assert.equal(view,'submit');
      assert.equal(await shareFingerprint(command),fingerprint);
      const now=new Date();
      if(command.action==='create'){
        assert.equal(command.assetId,asset.id);
        assert.equal(command.version,asset.version);
        const share={...asset,shareId:randomUUID(),createdAt:now.toISOString(),
          expiresAt:command.expiry.at,revokedAt:null,memo:command.memo};
        active={share,digest:command.digest,ended:false};
      }else{
        assert.equal(command.shareId,active.share.shareId);
        active.share.revokedAt=now.toISOString();
        active.ended=true;
      }
      const result={key:command.key,state:'committed',action:command.action,changed:true,share:active.share};
      receipts.set(command.key,{result:structuredClone(result),fingerprint:await shareFingerprint(command)});
      return Response.json(result);
    },
    async USERS_VERIFIED_PDF_SHARE_READER(request){
      assert.equal(request.url,recipientGateway+recipientPdfPath);
      assert.equal(request.headers.get('cookie'),null);
      assert.equal(request.headers.get('authorization'),null);
      assert.equal(request.headers.get('range'),null);
      activity.push({operation:'recipient',method:request.method});
      if(!active||request.headers.get('x-share-digest')!==active.digest)return new Response(null,{status:404});
      if(active.ended)return new Response(null,{status:410});
      const headers={'content-type':'application/pdf','content-length':String(bytes.length),
        'x-pdf-name':encodeURIComponent(asset.name),'x-share-expires':active.share.expiresAt,'x-asset-sha256':hash};
      if(request.method==='HEAD')return new Response(null,{headers});
      const data=Buffer.from(bytes);
      if(tamper)data[data.length-1]^=1;
      if(stopAfterGet)active.ended=true;
      return new Response(data,{headers});
    },
  }});
  t.after(()=>mf.dispose());
  return {mf,asset,bytes,activity,setTamper:value=>{tamper=value;},endAfterReading:()=>{stopAfterGet=true;},
    seedEndedShare(digest){
      const now=new Date();
      active={share:{...asset,shareId:randomUUID(),createdAt:now.toISOString(),
        expiresAt:new Date(Date.now()+120_000).toISOString(),revokedAt:null,memo:''},digest,ended:false};
    }};
}

async function account(mf,user){
  const login=await mf.dispatchFetch(origin+'/api/account/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({email:'user-'+user+'@example.invalid',password:TEST_PASSWORD})});
  assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const page=await mf.dispatchFetch(origin+'/dashboard/shares',{method:'HEAD',headers:{Cookie:cookie}});
  const scope=page.headers.get(workspaceScopeHeader);
  assert.match(scope,/^[a-f0-9]{64}$/);
  return {cookie,scope};
}

function own(mf,auth,body,suffix=''){
  return mf.dispatchFetch(origin+ownerSharePath+suffix,{method:body?'POST':'GET',
    headers:{Cookie:auth.cookie,[workspaceScopeHeader]:auth.scope,
      ...(body?{Origin:origin,'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
}

function get(mf,token,options={}){
  const {method='GET',range,host=recipient}=options;
  return mf.dispatchFetch(host+recipientPdfPath,{method,headers:{Authorization:'Bearer '+token,Cookie:'external=ignored',
    ...(range?{Range:range}:{})}});
}

const create=async(asset,token)=>({action:'create',key:randomUUID(),assetId:asset.id,version:asset.version,
  digest:await tokenDigest(token),memo:'synthetic share',expiry:{at:new Date(Math.ceil((Date.now()+120_000)/60_000)*60_000).toISOString()}});

test('production share stays closed with bindings only and blocks new links on an unapproved recipient host',async t=>{
  const one=await fixture(t);
  const alice=await account(one.mf,'a');
  assert.equal((await own(one.mf,alice)).status,404);
  assert.equal((await get(one.mf,createShareToken())).status,421);
  assert.deepEqual(one.activity,[]);
  const two=await fixture(t,{owner:true,reader:true,recipientOrigin:'https://different.example-cv.com'});
  const session=await account(two.mf,'a');
  const list=await (await own(two.mf,session)).json();
  assert.equal(list.recipientOrigin,undefined);
  assert.equal((await own(two.mf,session,await create(two.asset,createShareToken()))).status,409);
  assert.equal((await get(two.mf,createShareToken(),{host:'https://different.example-cv.com'})).status,421);
  assert.equal(two.activity.length,1);
});

test('ordinary PDF share scopes owner mutations and verifies bytes and current admission for recipients',async t=>{
  const f=await fixture(t,{owner:true,reader:true});
  const [alice,bob]=await Promise.all([account(f.mf,'a'),account(f.mf,'b')]);
  const list=await (await own(f.mf,alice)).json();
  assert.equal(list.recipientOrigin,recipient);
  assert.deepEqual(list.assets,[f.asset]);
  assert.equal((await own(f.mf,bob)).status,403);
  const token=createShareToken();
  const command=shareCommand(await create(f.asset,token));
  assert.equal((await own(f.mf,{...bob,scope:alice.scope},command)).status,409);
  const response=await own(f.mf,alice,command);
  assert.equal(response.status,200,await response.clone().text());
  const result=await response.json();
  const query={key:command.key,fingerprint:await shareFingerprint(command)};
  assert.deepEqual(await (await own(f.mf,alice,query,'/receipt')).json(),result);
  assert.equal((await f.mf.dispatchFetch(recipient+recipientSharePath)).status,200);
  assert.equal((await get(f.mf,token,{host:origin})).status,404);
  assert.equal((await get(f.mf,createShareToken())).status,404);
  assert.equal((await get(f.mf,token,{range:'bytes=0-3'})).status,416);
  const visible=await get(f.mf,token);
  assert.equal(visible.status,200);
  assert.match(visible.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(Buffer.from(await visible.arrayBuffer()),f.bytes);
  f.setTamper(true);
  assert.equal((await get(f.mf,token)).status,404);
  f.setTamper(false);
  const revoke={action:'revoke',key:randomUUID(),shareId:result.share.shareId};
  assert.equal((await own(f.mf,alice,revoke)).status,200);
  assert.equal((await get(f.mf,token)).status,410);
  const pending=createShareToken();
  f.seedEndedShare(await tokenDigest(pending));
  f.endAfterReading();
  const ended=await get(f.mf,pending);
  assert.equal(ended.status,410);
  assert.equal(await ended.text(),'');
  assert.deepEqual(f.activity.filter(row=>row.operation==='recipient').slice(-2).map(row=>row.method),['GET','HEAD']);
});
