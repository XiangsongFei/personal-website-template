import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localSignedReader,protectSyntheticSessions} from './fixtures/s5-p74-reader.mjs';
import {productionFixture} from './s5-production-db.mjs';
import {projection} from './fixtures/s5-visitor.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {p74Install,p74Control} from '../scripts/s5/p74-install.mjs';
import {p75Install,p75Control} from '../scripts/s5/p75-install.mjs';
import {textCommand,emptyTextContent} from '../lib/editor/resume-text.ts';

const rpc=(f,user,view_key,command=null,target=user.target)=>f.call(user,'s5_release',{target,view_key,command});
const user=f=>f.register(randomUUID(),randomUUID());
const deny=(op,code='42501')=>assert.rejects(op,{code});

const cmd=(review,slug,visibility={})=>({action:'publish',requestId:randomUUID(),sourceVersionId:review.versionId,
 publicationRevision:review.revision,confirmation:{version:review.versionId,accept:true,languages:['zh','en'],
  contact:false,email:false,links:false,notice:'public-link-noindex-v1',slug,routeState:review.routeState,...visibility}});
async function save(f,u,revision,name){
 const content=emptyTextContent('profile');content.translations.zh.name=name;
 const input=textCommand({siteId:u.target,section:'profile',content,requestId:randomUUID(),expectedRevision:revision});
 return f.call(u,'save_resume_text',{input,canonical:JSON.stringify(input)},true);
}
async function review(f,u,slug,revision=0,visibility={},formal=true){
 const data=await rpc(f,u,'source');
 const basis={introduction:data.introduction.draft_revision,sections:Object.fromEntries(data.sections.map(row=>[row.section,row.revision]))};
 return rpc(f,u,'review',{slug,revision,basis,contact:false,links:false,email:false,...visibility,
   ...(formal?{purpose:'public-link-noindex-v1'}:{})});
}
async function setup(t){
 const f=await productionFixture(t);
 await f.sql(f.install);await f.sql(generalInstall(f.actorHash));await f.sql(privateControl('enable-private'));
 await f.sql(projection);
 await protectSyntheticSessions(f);

 return {...f,control:(...args)=>f.sql(p74Control(...args)),migration:p74Install(f.actorHash)};
}

import {p76Install,p76Control} from '../scripts/s5/p76-install.mjs';
import {addressReleaseInstall} from '../scripts/s5/address-release.mjs';

test('S5 explicit release, cancellation, manual reallocation and preserved history on PG17.12',async t=>{
 const f=await setup(t),a=await user(f),b=await user(f),c=await user(f);
 const slug='testing-lagoon',origin='https://sites.example-cv.com/'+slug;
 await save(f,a,0,'Synthetic project one');
 await rpc(f,a,'reserve',{slug});
 await f.sql(f.migration);
 const {read}=await localSignedReader(t,f);
 for(const key of ['visitor-on','publish-on','path-on','first-on'])await f.control(key);
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 await f.sql(p76Install(f.actorHash));await f.sql(p76Control(true));
 const publish=async(owner,name,revision)=>rpc(f,owner,'submit',cmd(await review(f,owner,name,revision),name));
 await publish(a,slug,0);
 const visit=()=>read(slug,origin);
 const initial=await visit();
 const install=addressReleaseInstall(f.actorHash);
 await deny(f.sql(install.replace(f.actorHash,'a'.repeat(64))));
 await deny(f.sql(install.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),'22012');
 await f.sql(install);
 await deny(f.sql(install));
 assert.deepEqual(await visit(),initial);
 const info=()=>rpc(f,a,'release-info');
 assert.equal((await info()).state,'disabled');
 const epoch=randomUUID();
 await f.sql(`INSERT INTO cv_product_private.s5_release_scope(site_id,epoch,enabled) VALUES('${a.target}','${epoch}',true)`);
 const state=await info();
 assert.equal(state.state,'published');
 const command=s=>({slug:s.slug,version:s.version,accept:true,requestId:randomUUID()});
 const start=command(state);
 await deny(rpc(f,b,'release',start,a.target));
 await deny(rpc(f,a,'release',{...start,accept:false}),'22023');
 const result=await rpc(f,a,'release',start);
 assert.equal(result.state,'confirmed');
 assert.deepEqual(await rpc(f,a,'release',start),result);
 await deny(visit(),'PT404');
 const pending=await info();
 assert.equal(pending.state,'recovering');assert.equal(pending.remaining,30);
 assert.equal((await rpc(f,a,'details')).publishing,false);
 assert.equal((await rpc(f,a,'rename-status')).enabled,false);
 await deny(rpc(f,b,'reserve',{slug}),'PT409');
 await deny(rpc(f,a,'review',{}),'PT409');
 const cancel=command(pending);
 await rpc(f,a,'cancel',cancel);
 await deny(visit(),'PT404');
 const restored=await info();assert.equal(restored.state,'withdrawn');
 assert.equal(restored.revision,2);
 await publish(a,slug,2);assert.equal((await visit()).siteId,a.target);
 await rpc(f,a,'submit',{action:'withdraw',sourceVersionId:null,requestId:randomUUID(),publicationRevision:3});
 assert.equal((await info()).state,'withdrawn');
 const again=command(await info());await rpc(f,a,'release',again);
 const check={ordinary:true,verifiedCompany:false,disputed:false,specialRights:false,routeClosed:true,cacheCleared:true,imagesRevoked:true,recoveryChecked:true};
 const operation=randomUUID();
 const recycle=(proof=check,token=operation)=>f.sql(`SELECT cv_product_private.s5_reclaim_address('${a.target}','${a.claims.sub}','${slug}','${token}','${again.requestId}','${epoch}','${JSON.stringify(proof)}')`);
 await deny(recycle(),'PT409');
 const live=command(await info());
 // Disposable fixtures shift only this synthetic deadline. No production clock override.
 await f.sql(`UPDATE cv_product_private.s5_release_log SET expires_at=clock_timestamp() WHERE request_id='${again.requestId}'`);
 assert.equal((await info()).state,'review');
 await deny(recycle({...check,cacheCleared:false}),'PT409');
 await deny(rpc(f,a,'cancel',live),'PT409');
 const race=await Promise.allSettled([recycle(),rpc(f,a,'cancel',live)]);
 assert.equal(race[0].value,'reclaim');assert.equal(race[1].reason.code,'PT409');
 assert.equal(await recycle(),'reclaim');
 // Deterministically test the other interleaving, with operator commit first.
 await deny(rpc(f,a,'cancel',live),'PT409');
 await deny(recycle(check,randomUUID()),'PT409');
 const intents=await Promise.allSettled([rpc(f,b,'reserve',{slug}),rpc(f,c,'reserve',{slug})]);
 assert.equal(intents.filter(x=>x.status==='fulfilled').length,1);
 const winner=intents[0].status==='fulfilled'?b:c;
 assert.equal((await rpc(f,winner,'details')).status.revision,0);
 await deny(visit(),'PT404');
 await deny(rpc(f,a,'cancel',live),'PT409');
 const history=who=>rpc(f,who,'history-list',{tab:'activity',before:null});
 assert.equal((await history(winner)).items.length,0);
 assert.equal((await history(a)).items.length,4);
 await save(f,winner,0,'A distinct project');await publish(winner,slug,0);
 assert.equal((await visit()).siteId,winner.target);
 assert.ok(!JSON.stringify(await visit()).includes('Synthetic project one'));
 await rpc(f,a,'reserve',{slug:'testing-delta'});
 assert.equal((await rpc(f,a,'details')).status.revision,4);
 await publish(a,'testing-delta',4);
 assert.equal((await history(a)).items.length,5);
});

import {personalPoolReview,trialLabel} from '../scripts/s5/single-pool.mjs';
test('single synthetic PG pool review requires one receipt, preflight and operator decision',async t=>{
 const f=await setup(t),owner=await user(f),other=await user(f);
 const slug=trialLabel;
 await rpc(f,owner,'reserve',{slug});
 await f.sql(f.migration);
 const {read}=await localSignedReader(t,f);
 for(const key of ['visitor-on','publish-on','path-on','first-on'])await f.control(key);
 await f.sql(p75Install(f.actorHash));await f.sql(p75Control('on'));
 await f.sql(p76Install(f.actorHash));await f.sql(p76Control(true));
 await f.sql(addressReleaseInstall(f.actorHash));
 const epoch=randomUUID();
 await f.sql(`INSERT INTO cv_product_private.s5_release_scope(site_id,epoch,enabled) VALUES('${owner.target}','${epoch}',true)`);
 const release=randomUUID(),state=await rpc(f,owner,'release-info');
 await rpc(f,owner,'release',{slug,version:state.version,accept:true,requestId:release});
 const plan={mode:'single-synthetic-v1',approved:true,namespace:'personal',
  site:owner.target,owner:owner.claims.sub,epoch,request:randomUUID(),release,slug,
  issuedAt:Date.now()-1000,validUntil:Date.now()+300000,
  evidence:{ordinary:true,verifiedCompany:false,disputed:false,specialRights:false,routeClosed:true,cacheCleared:true,imagesRevoked:true,recoveryChecked:true}};
 await deny(read(slug,'https://sites.example-cv.com/'+slug),'PT404');
 const sql=personalPoolReview(plan);
 const prefix="BEGIN;SET LOCAL ecv.synthetic_pool='single-synthetic-v1';";
 const early=prefix+sql;
 await deny(f.sql('BEGIN;'+sql+'COMMIT;'));
 await deny(f.sql(early+'COMMIT;'),'PT409');
 await deny(rpc(f,other,'reserve',{slug}),'PT409');
 // Move only the fixture's release deadline, never the database clock.
 await f.sql(`UPDATE cv_product_private.s5_release_log SET expires_at=clock_timestamp() WHERE request_id='${release}'`);
 await deny(f.sql(early+'COMMIT;'),'PT409');
 const transaction=prefix+personalPoolReview({...plan,issuedAt:Date.now(),request:randomUUID()});
 await deny(f.sql(transaction+'SELECT 1/0;COMMIT;'),'22012');
 await deny(rpc(f,other,'reserve',{slug}),'PT409');
 assert.equal(await f.sql(transaction+'COMMIT;'),'reclaim');
 assert.equal(await f.sql(transaction+'COMMIT;'),'reclaim');
 await rpc(f,other,'reserve',{slug});
 assert.equal((await rpc(f,other,'details')).status.revision,0);
 assert.deepEqual((await rpc(f,other,'history-list',{tab:'activity',before:null})).items,[]);
});
