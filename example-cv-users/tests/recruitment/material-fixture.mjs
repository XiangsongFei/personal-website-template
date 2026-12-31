// Disposable PG17 + GoTrue + PostgREST + compiled Worker + private editor.
// No model transport, messages, real accounts, production credentials or DNS.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { setup } from './worker.mjs';
import { fixture, facts } from './fixture.mjs';
import { privateEditor } from '../../lib/recruitment-review/workspace.node.mjs';
import { simulatedMaterials } from '../fixtures/material-adapter.mjs';

export async function workspaceFixture(t) {
  const f = await fixture(t);
  await f.open();
  const r = await f.account('r');
  await f.sql(`INSERT INTO cv_recruit.staff VALUES('${r.id}','review',now()+interval '1 hour')`);
  const teams=[];
  for(const tag of ['team-a','team-b']){
    const {org}=await f.change(tag,'createOrg',{name:'Synthetic '+tag});
    await f.change(tag,'submitOrg',{org,revision:1});
    await f.change('r','approve',{org,revision:2,human:true});
    const {id:job}=await f.change(tag,'saveJob',{org,title:'Analyst '+tag,revision:0,spec:facts});
    teams.push({org,job,owner:(await f.account(tag)).id,tag});
  }
  const disclosure={name:'Fictional',projects:'Built a sample chart.'};
  await f.change('test-author','saveDraft',{revision:0,spec:facts,details:disclosure});
  await f.change('test-author','publishCard',{revision:1,agree:true,search:true,contact:true,
    consentVersion:2,preview:facts,disclosure,show:[...Object.keys(facts),...Object.keys(disclosure)]});
  const dir=mkdtempSync(join(tmpdir(),'material-test-'));
  const open=()=>privateEditor({file:join(dir,'private.sqlite'),adapter:simulatedMaterials(),
    batch:'isolated',allocations:teams.map(({org,owner})=>({org,owner,cap:1000,requests:100,hold:10}))});
  let editor=open();
  t.after(()=>{editor.close();rmSync(dir,{recursive:true});});
  const bridge={fixture:f,orgs:teams.map(x=>x.org),async fetch(req){
    assert.equal(req.method,'POST');
    assert.equal(req.headers.has('cookie'),false);
    assert.equal(req.headers.has('authorization'),false);
    const raw=await req.text();
    const out=await editor.fetch(req.url,{method:req.method,body:raw});
    console.log('editor bridge',JSON.parse(raw).action,out.status,req.url);
    return out;
  }};
  const worker=await setup(t,undefined,undefined,undefined,false,undefined,bridge);
  return {worker, teams, restart:()=>{editor.close();editor=open();}};
}
