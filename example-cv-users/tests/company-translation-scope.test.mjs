import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './company/translation-fixture.mjs';
import {selection,place} from '../lib/company/translation-scope.ts';
import {digestText} from '../lib/company/translation-fields.ts';

test('section, page and site include only visible, saved slots with genuine blank targets',t=>{
 const {draft}=fixture(t);
 Object.assign(draft.zh,{name:'晴港',tagline:'花园',contact:'私人',team:'团队',history:'发展',business:'服务'});
 draft.en.name='Keep';
 draft.items[0].zh.name='产品';
 draft.items[1].zh.name='案例';
 const saved=structuredClone(draft);
 assert.equal(selection(draft,saved,'identity','zh','section').length,1);
 assert.equal(selection(draft,saved,'identity','zh','page').length,3);
 const rows=selection(draft,saved,'product','zh','site');
 assert.equal(rows.length,5);
 draft.items.reverse();
 const result=place(draft,rows[3],'zh','Product');
 assert.equal(result.items[1].en.name,'Product');
 assert.equal(draft.items[1].en.name,'');
 assert.throws(()=>place(result,rows[3],'zh','Replacement'),/STALE/);
 draft.items[1].visible=false;
 assert.equal(selection(draft,saved,'product','zh','site').length,4);
 draft.zh.tagline='改写';
 assert.throws(()=>place(draft,rows[0],'zh','Garden'),/STALE/);
});
test('manual regeneration requires a matching completed request and cannot fork or send unknown again',async t=>{
 const f=fixture(t),a=await f.suggest();
 const b=await f.suggest({regenerate:a.request});
 assert.equal((await f.send(b)).status,409);
 assert.equal((await f.send(a)).status,200);
 assert.equal((await f.send({...b,text:'别的条件'})).status,409);
 assert.equal((await f.send(b)).status,200);
 assert.equal((await f.send({...b,action:'checkTranslation',suggestionDigest:await digestText('Garden study')})).status,200);
 assert.equal((await f.send(await f.suggest({regenerate:a.request}))).status,409);
 assert.equal((await f.send(await f.suggest({regenerate:b.request}))).status,409);
 assert.equal(f.calls.length,2);
});
