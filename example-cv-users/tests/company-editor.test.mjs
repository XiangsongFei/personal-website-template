import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID as id} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fixturePng,fixtureReplacementPng} from './fixtures/private-assets.mjs';
import {checkImage,poster} from './company/check-image.mjs';
import {sampleCompany} from './company/sample.mjs';
import {validCompany} from '../lib/company/model.ts';
import {companyHtml} from '../lib/company/template.ts';
import {companyAccess,companyApi,configuration,createCompanyEngine,rights,room} from '../lib/company/service.mjs';
import {companyVisitor,openJobs} from '../lib/company/visitor.mjs';

function store(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const storage={sql:{exec:(query,...args)=>({toArray:()=>db.prepare(query).all(...args)})},
   transactionSync(fn){db.exec('BEGIN');try{const v=fn();db.exec('COMMIT');return v;}catch(error){db.exec('ROLLBACK');throw error;}}};
 return ()=>createCompanyEngine(storage);
}
function setup(t){
 const open=store(t),actor=id(),org=id(),slug='perch-demo',origin='https://example-cv.com';
 const plan={org,slug,epoch:1,validUntil:Date.now()+3600000,editors:[id()]};
 const team={org,state:'approved',role:'owner',expires:new Date(plan.validUntil).toISOString()};
 let engine=open();
 let version=0;
 const call=(action,args={},who=actor,role='owner')=>{
  const out=engine.run(plan,who,{...team,role},{org,action,request:id(),expected:version,...args},origin);
  if(out.status===200&&out.body.version)version=out.body.version;
  return out;
 };
 const ok=(...args)=>{const r=call(...args);assert.equal(r.status,200,args[0]+':'+r.body?.code);return r.body;};
 const directory={...plan,confirmed:true,active:true,jobs:[]};
 const env={ECV_COMPANY_MODE:'editor-v1',ECV_COMPANY_SITES:JSON.stringify([plan]),ECV_COMPANY_ORIGIN:origin,
   ECV_COMPANY_PUBLIC:'visitor-v1',ECV_COMPANY_STORE:{getByName(name){assert.equal(name,room(org));return {
    visit:(o,e,p,t,tier)=>o===org&&e===plan.epoch?engine.visit(plan,p,t,tier):null,
    run:(team,actor,cmd,epoch)=>epoch===plan.epoch?engine.run(plan,actor,team,cmd,origin):null};}},
   ECV_COMPANY_REGISTRY:{fetch:async()=>Response.json(directory)}};
 const get=(path='/company/'+slug)=>{const u=new URL(path,origin);return companyVisitor(new Request(u),u,env);};
 function publish(extra={}){ok('review');directory.publicationId=ok('publish',{confirm:true,...extra}).published.id;}
 function upload(image=fixturePng){return ok('upload',{image:image.toString('base64'),name:'sample.png'}).assets[0].id;}
 return {call,ok,env,get,upload,publish,plan,team,actor,directory,restart:()=>{engine=open();}};
}
test('blank configuration, role mapping and exact organization',async t=>{
 const {env,plan,team,actor}=setup(t);
 assert.deepEqual(configuration({}),[]);
 assert.deepEqual(configuration({...env,ECV_COMPANY_SITES:JSON.stringify([plan,plan])}),[]);
 assert.equal(rights(plan,actor,{...team,state:'unavailable'}),null);
 assert.equal(rights(plan,actor,{...team,role:'admin'}).companyPublish,true);
 assert.equal(rights(plan,actor,{...team,role:'hr'}).companyWritable,false);
 assert.equal(rights(plan,plan.editors[0],{...team,role:'viewer'}).companyPublish,false);
 const rows=[{...team},{...team,org:id(),companySite:true}];companyAccess(env,actor,rows);
 assert.equal(rows[0].companySite,true);assert.equal(rows[1].companySite,undefined);
 assert.equal((await companyApi(env,actor,{org:plan.org,action:'load'},async()=>[])).status,403);
});
test('editor can save, owner publishes, HR and viewer cannot overwrite; staff changes retain history',async t=>{
 const {ok,call,get,plan,publish}=setup(t);
 const draft=sampleCompany();
 const request=id(),cmd={draft,request,expected:0};
 ok('save',cmd,plan.editors[0],'viewer');
 ok('save',cmd,plan.editors[0],'viewer');
 assert.equal(call('save',{draft,expected:0}).status,409);
 for(const role of ['viewer','hr'])assert.equal(call('save',{draft},id(),role).status,403);
 assert.equal(call('publish',{confirm:true}).status,422);
 ok('review',{},plan.editors[0],'viewer');
 assert.equal(call('publish',{confirm:true},plan.editors[0],'viewer').status,403);
 publish();
 const publicText=await(await get()).text();
 assert.match(publicText,/栖木/);assert.doesNotMatch(publicText,/studio@example|园艺师/);
 assert.equal(ok('load',{},id(),'admin').draft.zh.name,draft.zh.name);
});
test('grants do not follow replacement, restore, revoke, reissue or epoch changes',async t=>{
 const {ok,get,env,plan,publish,upload,restart}=setup(t);
 const draft=sampleCompany(),asset=upload(),slot=draft.items[0].id;
 draft.items[0].image=asset;
 const revision=ok('save',{draft}).version;
 publish();assert.doesNotMatch(await(await get()).text(),/<img/);
 ok('grant',{confirm:true,slot,asset});assert.doesNotMatch(await(await get()).text(),/<img/);
 publish();const link=(await(await get()).text()).match(/<img src="([^"]+)"/)[1];
 assert.deepEqual(Buffer.from(ok('asset',{id:asset}).image,'base64'),fixturePng);
 await checkImage(await get(link),fixturePng);
 draft.items.reverse();draft.items[2].zh.name='更名';assert.equal(ok('save',{draft}).grants[slot],asset);
 restart();assert.equal((await get(link)).status,200);
 ok('revoke',{confirm:true,slot,asset});assert.equal((await get(link)).status,404);
 ok('grant',{confirm:true,slot,asset});assert.equal((await get(link)).status,404);
 publish();draft.items[2].image=upload(fixtureReplacementPng);
 assert.deepEqual(ok('save',{draft}).grants,{});
 ok('restore',{target:revision,confirm:true});publish();assert.doesNotMatch(await(await get()).text(),/<img/);
 plan.epoch++;env.ECV_COMPANY_SITES=JSON.stringify([plan]);assert.equal((await get()).status,404);
 const fresh=ok('load');assert.equal(fresh.published,null);assert.ok(fresh.draft.zh.name);
});
test('directory pin, withdrawal, contact and team approval, valid public jobs only',async t=>{
 const {ok,get,directory,env,plan,publish}=setup(t);
 const draft=sampleCompany();
 ok('save',{draft});publish({team:true,contact:true});
 const job={title:{zh:'植物观察员',en:'Observer'},org:plan.org,active:true,public:true,approved:true,url:'https://jobs.example.invalid/1',validUntil:Date.now()+10000};
 directory.jobs=[job,{...job,public:false},{...job,org:id()},{...job,active:false},{...job,validUntil:0},{...job,approved:false}];
 assert.equal(openJobs(directory.jobs,plan.org,'zh',Date.now()).length,1);
 const front=await(await get()).text();assert.match(front,/studio@example/);assert.match(front,/园艺师/);
 assert.match(await(await get('/company/perch-demo/careers?lang=en')).text(),/Observer/);
 directory.jobs=[];assert.doesNotMatch(await(await get('/company/perch-demo/careers')).text(),/植物观察员/);
 directory.active=false;assert.equal((await get()).status,404);
 directory.active=true;ok('withdraw',{confirm:true});assert.equal((await get()).status,404);
 publish();env.ECV_COMPANY_PUBLIC='off';assert.equal((await get()).status,404);
});
test('private content review and seven simulated tasks never mutate source or publish',t=>{
 const {ok}=setup(t),draft=sampleCompany();ok('save',{draft});
 for(const task of ['tagline','about','strengths','product','culture','careers','translate']){
  const row=ok('assist',{lang:'zh',task,field:'name'});
  assert.equal(row.advice.mode,'simulation');assert.deepEqual(row.draft,draft);assert.equal(row.published,null);
 }
 assert.equal(ok('load').calls,7);
});
test('bilingual layouts, stable validation, optional fields and presentation text',()=>{
 const draft=sampleCompany();
 for(const lang of ['zh','en'])for(const template of ['business','studio','careers']){
  draft.template=template;assert.ok(validCompany(draft));
  const html=companyHtml(draft,{lang,images:new Map(),team:false,contact:false});
  assert.ok(html.includes(draft[lang].name));assert.ok(html.includes(draft.items[2][lang].solution));
  assert.ok(!html.includes('studio@example'));
 }
 draft.items[1].id=draft.items[0].id;assert.equal(validCompany(draft),false);
});

test('two derivative sizes, private pixels, legacy links and grants shared by two placements',async t=>{
 const {get,ok,publish,upload,env,plan,restart}=setup(t);
 const source=await poster(1600,1000),preview=await poster(640,400);
 const asset=upload(source),draft=sampleCompany();
 draft.logo=asset;draft.items[2].image=asset;
 const slot=draft.items[2].id;
 ok('save',{draft});
 ok('grant',{slot,asset,confirm:true});
 ok('grant',{slot:'logo',asset,confirm:true});publish();
 const html=await(await get()).text();
 const urls=Array.from(html.matchAll(/<a class="company-image" href="([^"]+)"[^>]*><img src="([^"]+)"/g),m=>m.slice(1));
 assert.equal(urls.length,2);
 const [[logo],[detail,thumb]]=urls;
 assert.notEqual(logo,detail);
 assert.match(detail,/\.detail\.png$/);assert.match(thumb,/\.thumb\.png$/);
 assert.ok(!html.includes(asset));
 assert.deepEqual(Buffer.from(ok('asset',{id:asset}).image,'base64'),source);
 await checkImage(await get(thumb),source,640,400,preview);
 await checkImage(await get(detail),source,1600,1000);
 const old=thumb.replace('.thumb.png','.png');
 await checkImage(await get(old),source,640,400,preview);
 restart();
 const request=new Request(new URL(detail,env.ECV_COMPANY_ORIGIN),{method:'HEAD'});
 const head=await companyVisitor(request,new URL(request.url),env);
 assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
 const read=env.ECV_COMPANY_REGISTRY.fetch;
 let n=0;
 env.ECV_COMPANY_REGISTRY.fetch=async()=>{
  if(++n===2)ok('revoke',{slot,asset,confirm:true});
  return read();
 };
 const interrupted=await get(detail);
 assert.equal(interrupted.status,404);assert.equal((await interrupted.arrayBuffer()).byteLength,0);
 for(const path of [thumb,old,detail])assert.equal((await get(path)).status,404);
 assert.equal((await get(logo)).status,200);
 ok('grant',{slot,asset,confirm:true});
 assert.equal((await get(detail)).status,404);publish();
 assert.equal((await get(detail)).status,404);
 plan.epoch++;env.ECV_COMPANY_SITES=JSON.stringify([plan]);
 assert.equal((await get(logo)).status,404);
});

test('team picture requires both slot consent and release consent; independent of office and history',async t=>{
 const {call,ok,get,upload,publish,restart,plan}=setup(t);
 const draft=sampleCompany();
 assert.equal(Object.hasOwn(draft,'teamImage'),false);
 const asset=upload(await poster(960,600));
 draft.teamImage=asset;
 const revision=ok('save',{draft}).version;
 const approve={slot:'teamImage',asset,confirm:true};
 assert.equal(call('grant',approve,plan.editors[0],'viewer').status,403);
 const html=async()=>await (await get()).text();
 publish({team:true});
 assert.doesNotMatch(await html(),/<img /);
 ok('grant',approve);publish();
 assert.doesNotMatch(await html(),/<img /);
 assert.equal(ok('load').grants.teamImage,undefined);
 ok('grant',approve);publish({team:true});
 const match=(await html()).match(/<a class="company-image" href="([^"]+)"[^>]*><img src="([^"]+)"/);
 assert.ok(match);
 restart();
 for(const url of match.slice(1))assert.equal((await get(url)).status,200);
 ok('revoke',approve);
 for(const url of match.slice(1))assert.equal((await get(url)).status,404);
 ok('restore',{target:revision,confirm:true});publish({team:true});
 assert.doesNotMatch(await html(),/<img /);
 ok('grant',approve);publish({team:true});
 const changed=(await html()).match(/<img src="([^"]+)"/)[1];
 draft.teamImage=upload(fixtureReplacementPng);
 const result=ok('save',{draft});
 assert.equal(result.grants.teamImage,undefined);
 assert.equal((await get(changed)).status,404);
});
test('overview returns only current counts and saved receipts within one organization',async t=>{
 const {plan,actor,team,env,ok,publish,upload}=setup(t);
 const cmd={op:'companySite',action:'overview',org:plan.org};
 const summary=async(teamRows=[team])=>companyApi(env,actor,cmd,async()=>teamRows);
 assert.equal((await summary([])).status,403);
 assert.equal((await summary([{...team,state:'unavailable'}])).status,403);
 const blank=(await summary()).body;
 assert.equal(blank.updated,null);
 assert.deepEqual(blank.sections,{zh:0,en:0});
 const draft=sampleCompany();draft.en.introduction='';
 ok('save',{draft});
 upload();
 publish();
 const result=(await summary()).body;
 assert.deepEqual(Object.keys(result).sort(),['assets','fields','publishedVersion','sections','updated','version']);
 assert.equal(result.sections.en,result.sections.zh-1);
 assert.equal(result.publishedVersion,ok('load').published.version);
 assert.equal(result.assets,1);
 assert.ok(result.updated>0);
 assert.equal(result.version,ok('load').version);
 ok('withdraw',{confirm:true});
 assert.equal((await summary()).body.publishedVersion,null);
});
