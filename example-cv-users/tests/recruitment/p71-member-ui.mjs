import assert from 'node:assert/strict';
import test from 'node:test';
import { client, stages, section, button } from './p51-cloud-harness.mjs';

const id = n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function team(n) {
  return {org:id(n),role:n===1?'hr':'admin',revision:4,state:'approved',
    expires:new Date(Date.now()+3600000).toISOString(),name:'Office '+n,profile:{}};
}
function ready(ms=9500) {
  return {reason:'ready',create:true,activate:true,prepare:true,execute:true,taskLimitReached:false,
    slotsFull:false,contactOwner:false,expired:false,validUntil:new Date(Date.now()+ms).toISOString()};
}
const job={id:id(4),revision:1,title:'Test role',spec:{skills:['sql'],cities:[],roles:[],years:null,type:[]}};
async function panel(t, status) {
  const open=await client(t);
  const rows=[team(1),team(2)];
  const {p,calls}=await open({handle:async(r,c)=>{
    if (c.op==='taskAccess') {
      assert.equal(c.revision,4);
      assert.ok([id(1),id(2)].includes(c.org));
      await status(r,c);
      return true;
    }
    const data={modules:{stages,duty:null,taskAccess:true},organizations:rows,jobs:[job],tasks:[],
      match:{items:[],more:false},browse:{items:[],more:false}};
    if (!Object.hasOwn(data,c.op)) return false;
    await r.fulfill({json:data[c.op]});
    return true;
  }});
  return {p,calls};
}
test('a delayed HR response cannot authorize a different organization', async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const {p,calls}=await panel(t,async(r,c)=>{
    if (c.org===id(1)) {
      started.resolve();
      await release.promise;
      await r.fulfill({json:ready()});
    } else await r.fulfill({json:{...ready(),create:false,activate:false,prepare:false,
      execute:false,contactOwner:true,expired:true,reason:'expired'}});
  });
  await started.promise;
  try {
    await p.locator('[data-team]').selectOption(id(2));
    await p.locator('[data-capacity=expired]').waitFor();
  } finally { release.resolve(); }
  await section(p,'jobs');
  await p.locator('[data-job]').click();
  const create=button(p,'创建任务草稿');
  await create.waitFor();
  assert.ok(await create.isDisabled());
  assert.equal(await p.locator('[data-capacity=ready],.capacity-facts').count(),0);
  assert.ok(!calls.includes('usage') && !calls.includes('newTask'));
});
test('expired or unknown capacity preserves the JD but disables new metering', async t=>{
  let fail=false;
  const {p,calls}=await panel(t,async r=>{
    if(fail) await r.fulfill({status:503,json:{unavailable:true}});
    else await r.fulfill({json:ready(2800)});
  });
  await p.locator('[data-capacity=ready]').waitFor();
  await section(p,'jobs');
  await p.locator('[data-job]').click();
  const create=button(p,'创建任务草稿');
  await create.waitFor();
  const text=p.locator('textarea[rows="6"]');
  await text.fill('Private JD edit');
  assert.ok(await create.isEnabled());
  fail=true;
  await p.locator('[data-capacity=unknown]').waitFor({timeout:5000});
  assert.equal(await text.inputValue(),'Private JD edit');
  assert.ok(await create.isDisabled());
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await p.getByText(/额度尚未核实/).waitFor();
  assert.ok(await create.isDisabled());
  assert.equal(await text.inputValue(),'Private JD edit');
  assert.ok(!calls.includes('usage')&&!calls.includes('newTask'));
});

test('V75 missing or invalid capability never starts a member read on refresh, team changes or polling',async t=>{
  const open=await client(t);
  const rows=[team(1),team(2)];
  const modules={stages,duty:null};
  const {p,calls}=await open({handle:async(r,c)=>{
    const data={modules,organizations:rows,jobs:[job],tasks:[],match:{items:[],more:false},browse:{items:[],more:false}};
    if(!Object.hasOwn(data,c.op)) return false;
    await r.fulfill({json:data[c.op]});
    return true;
  }});
  await p.locator('[data-capacity=unknown]').waitFor();
  await section(p,'jobs');
  await p.locator('[data-job]').click();
  const create=button(p,'创建任务草稿');
  await create.waitFor();
  assert.ok(await create.isDisabled());
  await p.locator('[data-team]').selectOption(id(2));
  await p.locator('[data-current-org="'+id(2)+'"]').waitFor();
  modules.taskAccess='true';
  const count=()=>calls.filter(op=>op==='modules').length;
  const before=count();
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await p.waitForResponse(r=>r.request().method()==='POST' && r.request().postDataJSON().op==='modules');
  await p.waitForResponse(r=>r.request().method()==='POST' && r.request().postDataJSON().op==='modules');
  assert.ok(count()>=before+2);
  await p.locator('[data-capacity=unknown]').waitFor();
  assert.equal(await p.locator('.capacity-facts').count(),0);
  assert.deepEqual(calls.filter(op=>['taskAccess','usage','arm','newTask'].includes(op)),[]);
});

test('signed HR opt-out preserves an already charged confirmation and task maintenance only',
  {timeout:120000},async t=>{
    const {setup}=await import('./worker.mjs');
    const {fixture}=await import('./fixture.mjs');
    const {memberAccess}=await import('../../scripts/recruitment/member-access.mjs');
    const {press,confirm}=await import('./p51-cloud-harness.mjs');
    const open=await client(t);
    const db=await fixture(t);
    const off=await setup(t,undefined,db);
    const on=await setup(t,undefined,db,'member-v1');
    await db.open();
    const review=await db.account('review');
    await db.sql(`INSERT INTO cv_recruit.staff VALUES('${review.id}','review',now()+interval '1 hour')`);
    const {org}=await db.change('owner','createOrg',{name:'North Pines'});
    await db.change('owner','submitOrg',{org,revision:1});
    await db.change('review','approve',{org,revision:2,human:true});
    const {application}=await db.change('member','apply',{org});
    await db.change('owner','admit',{org,id:application,revision:3,access:'hr',human:true});
    await db.sql(`INSERT INTO cv_recruit.limits VALUES('team:${org}',2,1,now()+interval '1 hour',1)`);
    const spec=job.spec;
    await db.change('person','saveDraft',{revision:0,spec});
    await db.change('person','publishCard',{revision:1,preview:spec,show:['skills'],contact:true,agree:true,search:true,consentVersion:2});
    const {id:jobId}=await db.change('owner','saveJob',{org,title:'Check skills',revision:0,spec});
    // Keep one real cookie jar and session scope across Worker versions.
    let current=off.mf;
    const session=await off.session('member',false,()=>current);
    const {p,calls}=await open({session});
    assert.ok(session.scope.length===64);
    await p.locator('[data-capacity=unknown]').waitFor();
    await section(p,'jobs');
    await p.locator('[data-job="'+jobId+'"]').click();
    const create=button(p,'创建任务草稿');
    await create.waitFor();
    assert.ok(await create.isDisabled());
    assert.ok(!calls.includes('usage')&&!calls.includes('taskAccess'));
    await db.sql("SET ecv.member_access='isolated-apply';"+memberAccess('apply'));
    current=on.mf;
    const refresh=()=>p.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await refresh();
    await p.locator('[data-capacity=ready]').waitFor();
    await create.click();
    confirm(p);
    await press(p,'确认启动');
    await press(p,'单独复核');
    confirm(p);
    await press(p,'确认复核并申请执行票');
    const finish=button(p,'最终人工确认');
    await finish.waitFor();
    await p.locator('[data-capacity=exhausted]').waitFor();
    assert.equal(await db.sql('SELECT count(*) FROM cv_recruit.usage'),'2');
    current=off.mf;
    await refresh();
    await p.locator('[data-capacity=unknown]').waitFor();
    const start=calls.length;
    assert.ok(await finish.isEnabled());
    confirm(p);
    await finish.click();
    await p.getByText(/已发起意向 · 1/).waitFor();
    await press(p,'暂停任务');
    await button(p,'恢复任务').waitFor();
    assert.ok(await button(p,'恢复任务').isDisabled());
    confirm(p);
    await press(p,'取消任务');
    await p.getByText(/已取消/).first().waitFor();
    assert.equal(calls.slice(start).includes('taskAccess'),false);
    assert.equal(calls.includes('usage'),false);
    for(const op of ['newTask','arm','execute','stopTask','cancelTask'])
      assert.equal(calls.filter(x=>x===op).length,1,op);
    assert.equal(await db.sql('SELECT count(*) FROM cv_recruit.usage'),'2');
    assert.equal(await db.sql('SELECT count(*) FROM cv_recruit.intents'),'1');
    await p.close();
  });
