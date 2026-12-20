import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import test from 'node:test';
import {expectedAssetSha256Header} from '../lib/assets/contract.ts';
import {handleOwnerFixedAssetRpc} from '../lib/assets/owner-fixed-repository.node.mjs';
import {createBusinessBinding} from '../lib/business/binding.mjs';
import {createIdentityAdapter} from '../lib/business/identity.mjs';
import {sha256} from '../lib/business/protocol.mjs';
import {TARGET} from '../lib/config.ts';
import {ownerFixedAsset} from '../worker/owner-fixed-assets.ts';
import {fixturePdf} from './fixtures/private-assets.mjs';

const bindingOrigin='https://users.assets.example.invalid';
const storageOrigin='https://'+TARGET+'.supabase.co';
const bearer='Bearer c3ludGhldGlj.bG9jYWw.cHJvb2Y';
const publishableKey='sb_publishable_OWNER_READ_TEST';

async function fixture(){
  const pdf=await fixturePdf(),digest=await sha256(pdf);
  const row={version:1,uid:crypto.randomUUID(),sessionId:crypto.randomUUID(),siteId:crypto.randomUUID(),
    assetId:crypto.randomUUID(),objectVersion:crypto.randomUUID(),nativeVersion:crypto.randomUUID(),
    kind:'pdf-en',size:pdf.length,sha256:digest};
  const calls=[],controls={
    repository:()=>Response.json(row),
    storage:()=>new Response(pdf,{headers:{'Content-Type':'application/pdf','Content-Length':String(pdf.length)}}),
  };
  const env={USERS_PROJECT_REF:TARGET,USERS_SUPABASE_URL:storageOrigin,USERS_PUBLISHABLE_KEY:publishableKey,
    USERS_OWNER_FIXED_ASSET_REPOSITORY:{async fetch(url,init){
      calls.push('qualify');
      assert.equal(url,'https://owner-fixed-assets.internal.example-cv.com/rpc/owner_fixed_asset');
      assert.equal(init.method,'POST');
      assert.equal(init.redirect,'manual');
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(new Headers(init.headers).get('authorization'),bearer);
      assert.equal(new Headers(init.headers).has('cookie'),false);
      assert.deepEqual(JSON.parse(init.body),{asset_key:row.assetId,expected_sha256:digest});
      return controls.repository();
    }},
  };
  const fetchStorage=async(url,init)=>{
    calls.push('fixed-version');
    const parsed=new URL(url);
    assert.equal(parsed.origin,storageOrigin);
    assert.equal(parsed.pathname,'/storage/v1/object/users-site-assets-private/'+row.siteId+'/'+row.assetId+'/'+row.objectVersion+'.pdf');
    assert.deepEqual([...parsed.searchParams],[['versionId',row.nativeVersion]]);
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'manual');
    assert.equal(init.cache,'no-store');
    const headers=new Headers(init.headers);
    assert.equal(headers.get('authorization'),bearer);
    assert.equal(headers.get('apikey'),publishableKey);
    assert.equal(headers.has('cookie'),false);
    return controls.storage();
  };
  const path='/api/files/'+row.assetId+'/content';
  return {calls,row,pdf,controls,env,path,run({method='GET',url=bindingOrigin+path,headers={},configuration=env}={}){
    return ownerFixedAsset(new Request(url,{method,headers:{
      authorization:bearer,[expectedAssetSha256Header]:digest,...headers,
    }}),configuration,fetchStorage);
  }};
}

test('the read service requests a fixed Storage version and checks the current Owner before exposing PDF bytes',async()=>{
  const f=await fixture();
  const response=await f.run();
  assert.equal(response.status,200,await response.clone().text().catch(()=>undefined));
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),f.pdf);
  assert.equal(response.headers.get('x-asset-sha256'),f.row.sha256);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(f.calls,['qualify','fixed-version','qualify']);
});

test('revocation or a changed pinned record during storage transfer withholds the response bytes',async()=>{
  for(const [name,expected,updated] of [
    ['revoked',403,()=>new Response(null,{status:403})],
    ['retargeted',404,row=>Response.json({...row,nativeVersion:crypto.randomUUID()})],
  ]){
    const f=await fixture();
    f.controls.repository=()=>f.calls.length===1?Response.json(f.row):updated(f.row);
    const response=await f.run();
    assert.equal(response.status,expected,name);
    assert.equal(response.headers.get('x-asset-sha256'),null);
    assert.deepEqual(f.calls,['qualify','fixed-version','qualify']);
  }
});

test('a missing fixed version, redirects, and wrong bytes never trigger a fallback read',async()=>{
  for(const [status,expected] of [[404,404],[302,503],[403,403],[200,404]]){
    const f=await fixture();
    const changed=Uint8Array.from(f.pdf);
    changed[changed.length-1]^=1;
    f.controls.storage=()=>new Response(status===200?changed:null,{status,
      headers:{'Content-Type':'application/pdf','Content-Length':String(changed.length)}});
    const response=await f.run();
    assert.equal(response.status,expected);
    assert.deepEqual(f.calls,['qualify','fixed-version']);
  }
});

test('a gateway cache hit cannot deliver an otherwise valid fixed version',async()=>{
  const f=await fixture();
  let cancelled=false;
  const cached=new ReadableStream({
    start(controller){controller.enqueue(f.pdf);controller.close();},
    cancel(){cancelled=true;},
  });
  f.controls.storage=()=>new Response(cached,{headers:{
    'Content-Type':'application/pdf','Content-Length':String(f.pdf.length),'CF-Cache-Status':'HIT',
  }});
  const response=await f.run();
  assert.equal(response.status,503);
  assert.equal(response.headers.get('x-asset-sha256'),null);
  assert.equal(cancelled,true);
  assert.deepEqual(f.calls,['qualify','fixed-version']);
});

test('an untrusted route or unusable repository record cannot dispatch Storage',async()=>{
  const f=await fixture();
  for(const [options,status] of [
    [{method:'POST'},404],[{url:bindingOrigin+'/api/files'},404],
    [{url:'https://other.invalid'+f.path},404],[{url:bindingOrigin+f.path+'?versionId=latest'},404],
    [{headers:{cookie:'session=unexpected'}},403],
    [{headers:{[expectedAssetSha256Header]:'bad'}},400],
    [{configuration:{...f.env,USERS_SUPABASE_URL:'https://other.invalid'}},503],
  ])assert.equal((await f.run(options)).status,status);
  assert.deepEqual(f.calls,[]);
  for(const rejected of [()=>new Response(null,{status:403}),()=>Response.json({...f.row,nativeVersion:null})]){
    f.controls.repository=rejected;
    const response=await f.run();
    assert.ok([403,503].includes(response.status));
  }
  assert.deepEqual(f.calls,['qualify','qualify']);
});

test('the separate private gateway connects the Worker to the exact authenticated read RPC',async()=>{
  const f=await fixture();
  const privateOrigin='https://owner-fixed-assets.internal.example-cv.com';
  const issuer=storageOrigin+'/auth/v1',pin=Array(32).fill('AC').join(':');
  const binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin,
    registrarHost:'pg.owner-file-repository.example.invalid'});
  const identity=createIdentityAdapter({issuer,clock:()=>500,auth:{
    async getClaims(token){
      assert.equal('Bearer '+token,bearer);
      return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',sub:f.row.uid,
        session_id:f.row.sessionId,exp:501,is_anonymous:false,amr:[{method:'password'}]}}};
    },
    async getUser(){
      return {data:{user:{id:f.row.uid,email_confirmed_at:'2026-01-01T00:00:00Z',is_anonymous:false}}};
    },
  }});
  let state='valid';
  const option={binding,identity,peerFingerprint:pin,trustedFingerprint:pin,
    signal:new AbortController().signal,openUnixRequest(config,receive){
      f.calls.push('private-rpc');
      assert.equal(config.socketPath,binding.socketPath);
      assert.equal(config.method,'POST');
      assert.equal(config.path,'/rpc/owner_fixed_asset');
      assert.equal(config.headers['Content-Profile'],'site_api');
      assert.equal(config.headers.authorization,bearer);
      assert.deepEqual(Object.keys(config.headers).sort(),
        ['authorization','Content-Type','Content-Length','Content-Profile','Accept-Profile'].sort());
      const result=new EventEmitter();
      result.end=body=>{
        assert.deepEqual(JSON.parse(body),{asset_key:f.row.assetId,expected_sha256:f.row.sha256});
        const output=state==='missing'?{status:404,json:{code:'PT404',details:'private'}}:
          {status:200,json:state==='wrong-session'?{...f.row,sessionId:crypto.randomUUID()}:f.row};
        receive(Object.assign(Readable.from([Buffer.from(JSON.stringify(output.json))]),{
          complete:true,statusCode:output.status,headers:{'content-type':'application/json'},
        }));
      };
      return result;
    },
  };
  const upstream=async(url,init,extraHeaders=[])=>{
    const target=new URL(url),headers=new Headers(init.headers);
    return handleOwnerFixedAssetRpc(Object.assign(Readable.from([Buffer.from(init.body)]),{
      method:init.method,url:target.pathname,complete:true,
      rawHeaders:['Host',target.host,'content-type',headers.get('content-type'),'authorization',headers.get('authorization'),
        'CF-Worker','example.com','CF-Connecting-IP','192.0.2.1','CF-Ray','test-ray','CF-Visitor','{"scheme":"https"}',
        'CDN-Loop','cloudflare','CF-EW-Via','edge','X-Forwarded-Proto','https','X-Forwarded-For','192.0.2.1',...extraHeaders],
    }),option);
  };
  f.env.USERS_OWNER_FIXED_ASSET_REPOSITORY.fetch=async(url,init)=>{
    const {status,json}=await upstream(url,init);
    return Response.json(json,{status});
  };
  const result=await f.run();
  assert.equal(result.status,200);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()),f.pdf);
  assert.deepEqual(f.calls,['private-rpc','fixed-version','private-rpc']);
  state='wrong-session';
  assert.equal((await f.run()).status,503);
  state='missing';
  assert.equal((await f.run()).status,404);
  const rejected=await upstream(privateOrigin+'/rpc/create_site',{method:'POST',body:'{}',
    headers:{authorization:bearer,'Content-Type':'application/json'}});
  assert.equal(rejected.status,404);
  for(const extraHeaders of [['cf-worker','duplicate.example'],['x-unexpected','unknown']]){
    const rejected=await upstream(privateOrigin+'/rpc/owner_fixed_asset',{method:'POST',
      body:JSON.stringify({asset_key:f.row.assetId,expected_sha256:f.row.sha256}),
      headers:{authorization:bearer,'Content-Type':'application/json'}},extraHeaders);
    assert.equal(rejected.status,400);
  }
  for(const outsideScope of [
    {privateOrigin:'https://other.internal.example-cv.com'},
    {project:'other-project'},
    {authIssuer:'https://other.supabase.co/auth/v1'},
    {testOnly:true},
  ]){
    option.binding=createBusinessBinding({project:TARGET,authIssuer:issuer,privateOrigin,
      registrarHost:'pg.owner-file-repository.example.invalid',...outsideScope});
    assert.equal((await f.run()).status,503);
  }
  option.binding=binding;
  option.peerFingerprint=undefined;
  assert.equal((await f.run()).status,403);
  assert.deepEqual(f.calls,['private-rpc','fixed-version','private-rpc','private-rpc','private-rpc']);
});

test('pinned read confirms both exact repository versions, never matching on digest alone',async()=>{
  const f=await fixture();
  const headers={'x-asset-expected-native-version':f.row.nativeVersion,'x-asset-expected-object-version':f.row.objectVersion};
  const ok=await f.run({headers});
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('x-asset-native-version'),f.row.nativeVersion);
  assert.equal(ok.headers.get('x-asset-object-version'),f.row.objectVersion);
  for(const field of Object.keys(headers)){
    f.calls.length=0;
    const wrong=await f.run({headers:{...headers,[field]:crypto.randomUUID()}});
    assert.equal(wrong.status,404);
    assert.equal(wrong.headers.get('x-asset-native-version'),null);
    assert.deepEqual(f.calls,['qualify']);
  }
  f.calls.length=0;
  assert.equal((await f.run({headers:{'x-asset-expected-native-version':f.row.nativeVersion}})).status,400);
  assert.deepEqual(f.calls,[]);
});
