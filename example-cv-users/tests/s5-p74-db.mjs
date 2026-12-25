import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {localSignedReader,protectSyntheticSessions} from './fixtures/s5-p74-reader.mjs';
import {productionFixture} from './s5-production-db.mjs';
import {projection} from './fixtures/s5-visitor.mjs';
import {generalInstall,privateControl} from '../scripts/s5/general-install.mjs';
import {p74Install,p74Control} from '../scripts/s5/p74-install.mjs';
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

test('P74 signed release and withdrawal on disposable PG',async t=>{
 const f=await setup(t),a=await user(f),b=await user(f);
 await save(f,a,0,'Atlas');
 await rpc(f,a,'reserve',{slug:'atlas'});
 const prior=await review(f,a,'atlas',0,{},false);
 await deny(f.sql(p74Install('a'.repeat(64))));
 await deny(f.sql(f.migration.replace(/COMMIT;\s*$/,'SELECT 1/0; COMMIT;')),'22012');
 await f.sql(f.migration);
 await deny(f.sql(f.migration));
 await deny(review(f,a,'atlas'));
 await deny(f.control('visitor-on'));
 await deny(f.control('publish-on'));
 await deny(f.control('first-on'));
 await f.control('visitor-off'); // independent closing path before reader setup
 const {read}=await localSignedReader(t,f);
 const atlas='https://sites.example-cv.com/atlas';
 await deny(read('atlas',atlas),'PT404');
 await deny(read('atlas',atlas,{},'0'.repeat(64)));
 await deny(read('atlas',atlas,{at:Math.floor(Date.now()/1000)-60}));
 await deny(read('atlas',atlas,{},undefined,'authenticated'));
 assert.equal((await rpc(f,a,'details')).publishing,false);
 await f.control('visitor-on');await f.control('publish-on');
 await deny(review(f,a,'atlas'));
 await f.control('path-on');
 const data=await review(f,a,'atlas');
 assert.equal(data.routeState,'reserved');assert.equal(data.origin,'https://sites.example-cv.com/atlas');
 const publish=cmd(data,'atlas');
 await deny(rpc(f,a,'submit',cmd(data,'atlas',{contact:true})));
 await deny(rpc(f,a,'submit',cmd(data,'atlas',{accept:false})));
 await deny(rpc(f,b,'submit',publish,a.target));
 const newer=await review(f,a,'atlas');
 assert.notEqual(newer.versionId,data.versionId);
 await deny(rpc(f,a,'submit',publish),'PT409');
 const accepted=cmd(newer,'atlas');
 const receipt=await rpc(f,a,'submit',accepted);
 assert.equal(receipt.receipt.pointer.revision,1);
 assert.deepEqual(await rpc(f,a,'receipt',accepted),receipt);
 assert.equal((await read('atlas',atlas)).publicationRevision,1);
 await deny(read('atlas','https://atlas.sites.example-cv.com'),'PT404');
 await deny(rpc(f,b,'details',null,a.target));
 await save(f,b,0,'River');
 await rpc(f,b,'reserve',{slug:'river'});
 const otherReview=await review(f,b,'river');
 const second=await rpc(f,b,'submit',cmd(otherReview,'river'));
 assert.equal(second.receipt.pointer.revision,1);
 assert.equal((await read('river','https://sites.example-cv.com/river')).siteId,b.target);
 await save(f,a,1,'Atlas updated');
 assert.equal((await read('atlas',atlas)).publicationRevision,1);
 const updated=await review(f,a,'atlas',1);
 const update=await rpc(f,a,'submit',cmd(updated,'atlas'));
 assert.equal(update.receipt.pointer.revision,2);
 assert.equal((await read('atlas',atlas)).publicationRevision,2);
 await f.control('site-off',a.target);
 await deny(read('atlas',atlas),'PT404');
 assert.equal((await read('river','https://sites.example-cv.com/river')).publicationRevision,1);
 await f.control('site-on',a.target);
 assert.equal((await read('atlas',atlas)).publicationRevision,2);
 await f.control('publish-off');
 const down={action:'withdraw',requestId:randomUUID(),sourceVersionId:null,publicationRevision:2};
 assert.equal((await rpc(f,a,'submit',down)).receipt.pointer.snapshotId,null);
 await deny(read('atlas',atlas),'PT404');
 assert.equal((await read('river','https://sites.example-cv.com/river')).publicationRevision,1);
 await f.control('visitor-off');
 await deny(read('river','https://sites.example-cv.com/river'),'PT404');
 assert.equal(await f.sql("SELECT private_enabled AND NOT publish_enabled AND NOT visitor_enabled FROM cv_product_private.s5_policy"),'t');
});
