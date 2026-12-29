import test from 'node:test';
import assert from 'node:assert/strict';
import {imageGrants} from '../lib/assets/image-grants.mjs';
test('grants are scoped, pin the version, and require an actual publish receipt',()=>{
 const w=imageGrants(),slot='project:a',c={siteId:'s',projectIds:['a','b'],references:{[slot]:'1',avatar:'2'},files:['1','2','3'].map(id=>({id,state:'ready',kind:id==='2'?'avatar':'image'}))};
 const release=n=>w.confirmed(c,{site_id:'s',changed:true,pointer:{revision:n}},'publish');
 assert.throws(()=>w.decide({...c,siteId:'s'},'project:z','1',true));
 assert.throws(()=>w.decide({...c,siteId:'x'},slot,'1',true));
 w.decide(c,slot,'1',true);assert.deepEqual(w.projection(),{});release(1);
 assert.throws(()=>release(1));assert.deepEqual(w.projection(),{[slot]:'1'});
 c.references[slot]='3';assert.equal(w.read(c,slot).granted,undefined);
 assert.equal(w.projection()[slot],'1');w.decide(c,slot,null,false);assert.deepEqual(w.projection(),{});
 w.decide(c,slot,'3',true);w.restore();release(2);assert.deepEqual(w.projection(),{});
});
