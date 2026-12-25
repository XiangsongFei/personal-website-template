// Local-only. Build the visitor first, then run with the same optional
// S5_VISITOR_BUILD_DIR and S5_VISITOR_RATE_PER_MINUTE as the build.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {request as httpRequest} from 'node:http';
import test from 'node:test';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {emptyTextContent,textSections} from '../lib/editor/resume-text.ts';

const scriptPath=resolve(process.env.S5_VISITOR_BUILD_DIR??'.runtime/s5-visitor','index.js');
const shared='https://sites.example-cv.com';
const slug='synthetic-alpine';
const single='https://'+slug+'.sites.example-cv.com';
const fallback=shared+'/'+slug;
const mode='self-publish-v1';

function published(origin){
  const siteId=randomUUID(),profile=emptyTextContent('profile');
  profile.translations.zh.name='临川 <Test>';
  profile.translations.en.name='Alpine & River';
  profile.translations.en.contactStatusHeading='private-status';
  const labels=emptyTextContent('site-text');
  labels.navigation.zh={contact:'private-contact',awards:'private-nav'};
  labels.translations.en={honorsLabel:'private-heading',portfolioLabel:'private-pdf'};
  const sections=Object.fromEntries(textSections.map(s=>[s,null]));
  sections.profile=profile;
  sections['site-text']=labels;
  sections.awards={entries:[{id:randomUUID(),position:0,translations:{zh:{name:'private-awards'}}}]};
  const intro={id:randomUUID(),position:0,translations:{zh:'社区 <script> & 峡谷',en:'Map the river.'}};
  const snapshot={basis:{siteId,introduction:1,sections:Object.fromEntries(textSections.map(s=>[s,sections[s]?1:0])),
    appearance:1,methodPairs:0,files:0},material:{introduction:{schema_version:1,entries:[intro]},sections,
    appearance:{...defaultPreviewAppearance,hidden:['awards']},methodPairs:[],files:[]}};
  return {origin,siteId,snapshotId:randomUUID(),publicationRevision:1,snapshot,references:[]};
}

async function open(t,{legacy=false,missing=false,extra=false}={}){
  const calls=[],errors=[];
  const state={respond:data=>Response.json(published(data.origin??single))};
  const mf=new Miniflare(convertV4MiniflareOptions({
    // Load the exact frozen bundle bytes; Miniflare scriptPath fails on this Mac's non-ASCII parent path.
    host:'127.0.0.1',port:0,modules:true,script:readFileSync(scriptPath,'utf8'),cf:false,
    compatibilityDate:'2026-08-15',compatibilityFlags:['nodejs_compat'],
    bindings:{SITE_VISIBILITY:legacy?'confirmed-snapshots-v1':mode,...(extra?{UNEXPECTED:'extra'}:{})},
    serviceBindings:missing?{}:{async SITE_READER(request){
      try{
        assert.equal(request.method,'POST');
        assert.equal(request.url,'https://reader.internal/current');
        assert.equal(request.headers.get('content-type'),'application/json');
        for(const key of ['cookie','authorization','if-none-match','x-workspace-draft-scope','x-forwarded-host','x-visitor-test'])
          assert.equal(request.headers.has(key),false,key);
        const data=await request.json();
        assert.deepEqual(Object.keys(data).sort(),legacy?['label']:['label','origin']);
        calls.push(data);
        return state.respond(data);
      }catch(error){errors.push(error.message);return new Response(null,{status:503});}
    }},
    outboundService(){errors.push('external request');return new Response(null,{status:503});},
  }));
  t.after(async()=>{await mf.dispose();assert.deepEqual(errors,[]);});
  async function get(url,status=200,method='GET',accept='text/html',headers={}){
    // The local ingress proxy rewrites Host in dispatchFetch. Use a real
    // loopback HTTP request preserving the target authority and Miniflare's
    // original-URL envelope so the deployed authority check stays intact.
    const base=await mf.ready;
    assert.equal(base.hostname,'127.0.0.1');
    const r=await new Promise((resolve,reject)=>{
      const req=httpRequest(base,{method,headers:{host:new URL(url).host,'MF-Original-URL':url,accept,
        cookie:'synthetic=private',authorization:'Bearer synthetic','x-workspace-draft-scope':'private',
        'x-forwarded-host':'not-trusted.invalid','x-visitor-test':'private','if-none-match':'"stale"',...headers}},res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('error',reject);
        res.on('end',()=>resolve(new Response(method==='HEAD'?null:Buffer.concat(chunks),
          {status:res.statusCode,headers:res.headers})));
      });
      req.on('error',reject);req.setTimeout(9000,()=>req.destroy(Error('local ingress timeout')));req.end();
    });
    assert.equal(r.status,status,method+' '+url+' HTTP '+r.status);
    for(const key of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])assert.equal(r.headers.get(key),'no-store');
    assert.match(r.headers.get('x-robots-tag'),/noindex/);
    assert.match(r.headers.get('content-security-policy')??'',/default-src 'none'|^$/);
    assert.equal(r.headers.has('set-cookie'),false);
    assert.equal(r.headers.has('location'),false);
    const body=await r.text();
    if(method==='HEAD'||(status!==200&&!legacy))assert.equal(body,'');
    return {r,body};
  }
  await mf.ready;
  return {calls,state,get};
}

test('visitor bundle contains no owner RPCs, credentials, test endpoints or external service transports',()=>{
  const source=readFileSync(scriptPath,'utf8');
  assert.match(source,/self-publish-v1/);
  assert.doesNotMatch(source,/USERS_|supabase\.co|example\.test|example\.invalid|ecv_s5_|\/auth\/v1|\/rest\/v1|\/Users\//);
});

test('both exact and path roots bind all variants to their single address, no visitor credentials or private fields',async t=>{
  const {calls,state,get}=await open(t);
  const sites=new Map([single,fallback].map(root=>[root,published(root)]));
  state.respond=({origin})=>Response.json(sites.get(origin));
  for(const origin of [single,fallback]){
    const home=origin===single?'/':'/'+slug;
    const canonical=origin===single?origin+'/':origin;
    const en=origin+'/en';
    for(const path of [origin===single?'/':'','/zh','/en']){
      const english=path==='/en';
      const {r,body}=await get(origin+path,200,'GET','application/json');
      assert.deepEqual(calls.at(-1),{label:slug,origin});
      assert.match(r.headers.get('content-type'),/^text\/html/);
      assert.equal(r.headers.get('content-language'),english?'en':'zh');
      assert.ok(body.includes('rel="canonical" href="'+(english?en:canonical)+'"'));
      assert.ok(body.includes('property="og:url" content="'+(english?en:canonical)+'"'));
      assert.ok(body.includes('hreflang="zh-CN" href="'+canonical+'"'));
      assert.ok(body.includes('hreflang="en" href="'+en+'"'));
      assert.ok(body.includes('class="public-nav-language" href="'+(english?home:new URL(en).pathname)+'"'));
      assert.ok(body.includes('<meta name="robots" content="noindex,nofollow">'));
      assert.ok(body.includes(english?'Alpine &amp; River':'临川 &lt;Test&gt;'));
      assert.ok(body.includes(english?'Map the river.':'社区 &lt;script&gt; &amp; 峡谷'));
      const nonce=r.headers.get('content-security-policy').match(/'nonce-([a-f0-9-]{36})'/)?.[1];
      assert.ok(nonce&&body.includes('nonce="'+nonce+'"'));
      assert.doesNotMatch(body,/private-|mailto:|<img |<script>|session_id|siteId|snapshotId|publicationRevision|dashboard|\/media\//);
      assert.doesNotMatch(body.replaceAll(nonce,''),/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/);
      await get(origin+path,200,'HEAD');
    }
  }
  assert.equal(calls.length,12);
});

test('unknown hosts, noncanonical paths, reserved labels, file routes and mutations do not reach the reader',async t=>{
  const {calls,get}=await open(t);
  for(const url of ['http://'+slug+'.sites.example-cv.com/','https://admin.sites.example-cv.com/',
    'https://example-cv.com/'+slug,'https://'+slug+'.sites.example.test/',single+':8080/',single+'.invalid/',
    single+'/en/',single+'//en',single+'/?query=1',single+'/dashboard',single+'/media/file',single+'/EN',
    shared+'/',shared+'/login',shared+'/admin',shared+'/a.b',shared+'/abc%2Fen',shared+'/ABC',shared+'/xn--test',
    fallback+'/',fallback+'/en/',fallback+'/zh?other',fallback+'/nested/en',fallback+'/api/sites',shared+'/'+'a'.repeat(49)]){
    await get(url,404);
  }
  await get(fallback,404,'GET','text/html',{host:'wrong.example.invalid'});
  for(const method of ['POST','PUT','DELETE','OPTIONS'])await get(fallback,404,method);
  assert.equal(calls.length,0);
});

test('missing or unexpected bindings fail closed with an empty response',async t=>{
  for(const bindings of [{missing:true},{extra:true}]){
    const {get,calls}=await open(t,bindings);
    await get(single+'/',404);
    await get(fallback+'/en',404);
    assert.equal(calls.length,0);
  }
});

test('stale versions, wrong roots, mismatched site IDs, unsupported media and malformed upstream responses cannot render',async t=>{
  const {state,get}=await open(t);
  for(const change of [
    row=>row.origin=single,row=>row.origin=shared+'/other',row=>row.publicationRevision=0,
    row=>row.snapshotId=null,row=>row.snapshot.basis.siteId=randomUUID(),row=>row.extra='private-data',
    row=>row.references.push({}),row=>row.snapshot.basis.files=1,row=>row.snapshot.material.sections.profile=null,
    row=>row.snapshot.basis.introduction=0,
  ]){
    const record=published(fallback);
    change(record);
    state.respond=()=>Response.json(record);
    await get(fallback,503);
  }
  for(const reply of [
    ()=>Response.redirect('https://redirect.invalid',302),()=>new Response('private failure',{status:500}),
    ()=>new Response('private failure',{status:403}),()=>new Response('not json',{headers:{'content-type':'application/json'}}),
    ()=>new Response(JSON.stringify(published(fallback)),{headers:{'content-type':'text/html'}}),
    ()=>new Response('x'.repeat(2_000_001),{headers:{'content-type':'application/json'}}),
  ]){
    state.respond=reply;
    await get(fallback,503);
  }
});

test('every request resolves the current publication, including updates and withdrawal',async t=>{
  const {calls,state,get}=await open(t);
  const row=published(fallback);
  state.respond=()=>Response.json(row);
  const first=await get(fallback);
  row.publicationRevision++;
  row.snapshotId=randomUUID();
  row.snapshot.material.sections.profile.translations.zh.name='更新';
  const next=await get(fallback);
  assert.notEqual(first.r.headers.get('content-security-policy'),next.r.headers.get('content-security-policy'));
  assert.match(next.body,/<h1>更新<\/h1>/);
  assert.doesNotMatch(next.body,/临川/);
  state.respond=()=>new Response('private failure',{status:404});
  await get(fallback,404);
  await get(fallback+'/zh',404);
  await get(fallback+'/en',404);
  await get(fallback,404,'HEAD');
  assert.equal(calls.length,6);
});

test('per-isolate request budget stops abnormal repeats before reader dispatch',async t=>{
  const {calls,state,get}=await open(t);
  const limit=Number(process.env.S5_VISITOR_RATE_PER_MINUTE??120);
  assert.ok(limit>=16&&limit<=180,'Use a test build with 16–180 requests/minute');
  state.respond=()=>new Response(null,{status:404});
  for(let i=0;i<limit;i++)await get(fallback,404);
  const {r}=await get(fallback,429);
  assert.equal(r.headers.get('retry-after'),'60');
  assert.equal(calls.length,limit);
});

test('the previous hostname-only reader and explicitly projected JSON still work in their original mode',async t=>{
  const {calls,state,get}=await open(t,{legacy:true});
  const {body}=await get(single+'/',200,'GET','application/json');
  assert.equal(JSON.parse(body).publicationRevision,1);
  assert.deepEqual(calls,[{label:slug}]);
  await get(fallback,404);
  state.respond=()=>new Response(null,{status:404});
  const missing=await get(single+'/en',404);
  assert.match(missing.body,/404/);
  assert.match(missing.r.headers.get('content-security-policy'),/nonce-/);
});
