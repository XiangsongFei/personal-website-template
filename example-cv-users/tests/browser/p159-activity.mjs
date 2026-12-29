import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {generalFixture,origin,button} from '../fixtures/s5-general.mjs';
import {profile} from './s5-general.mjs';
import {privateTextHistoryPath as path} from '../../lib/history/v41-contract.ts';

test('P159 saves, restored source, filters, link and reload', {timeout:180000}, async t=>{
 const g=await generalFixture(t,{selfPublish:true});
 const a=await g.login('a'),p=a.p;
 a.target=(await a.preview()).siteId;
 const cmd=(operation,source_revision=null,basis=null,request_id=null)=>({target:a.target,section:'profile',operation,source_revision,basis,request_id});
 const api=async(...args)=>(await a.api(path,cmd(...args))).body;
 const list=async(operation,before)=>(await api(operation,before)).items;
 await profile(a,'版本一');await profile(a,'版本二');
 assert.equal((await api('compare',1)).currentRevision,2);
 assert.equal((await list('list')).length,2);
 const key=randomUUID();
 await api('restore',1,2,key);await api('restore',1,2,key);
 const all=await list('list_activity');
 assert.deepEqual(all.map(x=>[x.revision,x.action,x.sourceRevision]),[[3,'restore',1],[2,'save',null],[1,'save',null]]);
 assert.deepEqual(await list('list_saves'),all.slice(1));
 assert.deepEqual(await list('list_restores'),all.slice(0,1));
 assert.deepEqual(await list('list_activity',3),all.slice(1));
 assert.equal((await api('detail',3)).content.translations.zh.name,'版本一');
 console.log('real PG history',all.map(x=>[x.revision,x.action,x.sourceRevision]));
 await p.goto(origin+'/dashboard/history');
 const rows=p.locator('.history-timeline .history-row');
 await rows.nth(2).waitFor();
 for(const [label,n]of [['保存',2],['恢复为草稿',1]]){
  await button(p,'操作').click();await button(p,label).click();await button(p,'应用筛选').click();
  await p.waitForFunction(n=>document.querySelectorAll('.history-timeline .history-row').length===n,n);
 }
 assert.match(await rows.first().innerText(),/从版本 1 恢复为版本 3/);
 await rows.first().click();await button(p,'前往相关版本').click();
 await p.locator('.history-row[data-related]').waitFor();
 await p.setViewportSize({width:390,height:844});await p.reload();
 await p.getByRole('tab',{name:'修改记录',exact:true}).click();await rows.nth(2).waitFor();
 assert.ok(g.requests.some(r=>r.path===path));
 assert.deepEqual(g.requests.filter(r=>r.status>=400),[]);
 console.log('history HTTP 200',g.requests.filter(r=>r.path===path).length);
});
