import test from 'node:test';
import assert from 'node:assert/strict';
import { commands, permits, permitsReceipt } from '../../lib/recruitment/contract.ts';
import { fixture, facts } from './fixture.mjs';
import { setup } from './worker.mjs';

const write = (op, args) => ({ op, request: crypto.randomUUID(), ...args });
const receipt = cmd => ({ op: 'receipt', request: cmd.request });
async function via(actor, cmd, expected = 200, headers = {}) {
  const r = await actor.visit('/api/recruitment', cmd, 'POST', headers);
  const row = await r.json();
  assert.equal(r.status, expected, cmd.op + ' returned ' + r.status);
  assert.match(r.headers.get('cache-control'), /no-store/);
  if (expected !== 200) assert.deepEqual(row, { unavailable: true });
  return row;
}
async function snapshot(db) {
  return JSON.parse(await db.sql(`SELECT json_build_object(
    'units',(SELECT count(*) FROM cv_recruit.usage),
    'tasks',(SELECT count(*) FROM cv_recruit.tasks),
    'tickets',(SELECT count(*) FROM cv_recruit.tickets),
    'meteredReceipts',(SELECT count(*) FROM cv_recruit.receipts WHERE action IN ('newTask','arm')),
    'intents',(SELECT count(*) FROM cv_recruit.intents))`));
}
async function world(t) {
  const db = await fixture(t);
  assert.equal(await db.sql("SELECT position('taskAccess' in prosrc)=0 FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure"),'t');
  const rpc = [];
  const hooks = {};
  const site = { ...db, async wire(path, method, body, token) {
    if (path !== '/rpc/ecv_recruitment_v1') return db.wire(path,method,body,token);
    const {op} = JSON.parse(body.payload).args;
    rpc.push(op);
    await hooks.before?.(op);
    const result = await db.wire(path,method,body,token);
    return hooks.after ? hooks.after(op,result) : result;
  }};
  const on = await setup(t, undefined, site);
  const off = await setup(t, '8,9,10,11,12', site);
  await db.open();
  const active = {worker:on.mf};
  const session = (tag,signup=true) => on.session(tag,signup,()=>active.worker);
  const review = await db.account('checker');
  await db.sql(`INSERT INTO cv_recruit.staff VALUES('${review.id}','review',now()+interval '1 hour')`);
  async function team(tag,name) {
    const {org} = await db.change(tag,'createOrg',{name});
    await db.change(tag,'submitOrg',{org,revision:1});
    await db.change('checker','approve',{org,revision:2,human:true});
    return org;
  }
  const org = await team('owner','Cedar Studio');
  const owner = await session('owner',false);
  const {id:job} = await db.change('owner','saveJob',{org,revision:0,title:'Engineer',spec:facts});
  await db.sql(`INSERT INTO cv_recruit.limits VALUES('team:${org}',20,2,now()+interval '1 hour',1)`);
  const newTask = () => write('newTask',{org,job,jobRevision:1,title:'Check',jd:'Test only'});
  async function seed() {
    await db.change('person','saveDraft',{spec:facts,revision:0});
    await db.change('person','publishCard',{preview:facts,revision:1,agree:true,search:true,contact:true,
      show:Object.keys(facts),consentVersion:1});
    const [card] = (await via(owner,{op:'browse',org,page:0})).items;
    const previous = newTask();
    const {task} = await via(owner,previous);
    await via(owner,write('activate',{org,task,revision:1,human:true}));
    const arm = () => write('arm',{org,task,id:card.id,version:card.revision,human:true,revision:2});
    return {previous,task,arm};
  }
  const close = stage => db.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage='+stage);
  return {db,org,owner,session,team,active,on,off,seed,newTask,close,rpc,hooks};
}
function minimal(data,op) {
  assert.deepEqual(Object.keys(data).sort(),['at','operation','recorded']);
  assert.equal(data.recorded,true);
  assert.equal(data.operation,op);
  assert.ok(Number.isFinite(Date.parse(data.at)));
}

for (const worker of [true,false]) for (const database of [true,false]) {
  test('V75 metering and receipt with Worker S13 '+worker+' and DB S13 '+database,async t=>{
    const {db,owner,org,active,off,seed,close,newTask,rpc} = await world(t);
    const {task,previous,arm} = await seed();
    if (!database) await close(13);
    if (!worker) active.worker = off.mf;
    const enabled = worker && database;
    assert.equal((await via(owner,{op:'modules'})).stages.includes(13),enabled);
    const before = await snapshot(db);
    rpc.length = 0;
    const create = newTask(), prepare = arm();
    const result = await owner.visit('/api/recruitment',create);
    const approval = await owner.visit('/api/recruitment',prepare);
    await result.arrayBuffer();
    const {revision} = await approval.json();
    const after = await snapshot(db);
    const history = await owner.visit('/api/recruitment',receipt(previous));
    const data = await history.json();
    const list = await via(owner,{op:'tasks',org});
    assert.ok(list.some(row=>row.id===task && row.state==='active'));
    const {revision:paused} = await via(owner,write('stopTask',{org,task,revision:revision??2}));
    await via(owner,write('cancelTask',{org,task,revision:paused,human:true}));
    const state = await db.sql(`SELECT state FROM cv_recruit.tasks WHERE id='${task}'`);
    const forwarded = rpc.filter(op=>op==='newTask'||op==='arm');
    t.diagnostic(JSON.stringify({worker,database,before,after,newTask:result.status,arm:approval.status,
      receipt:history.status,forwarded,state}));
    assert.equal(state,'cancelled');
    assert.deepEqual(before,{units:1,tasks:1,tickets:0,meteredReceipts:1,intents:0});
    assert.deepEqual(after,enabled?{units:3,tasks:2,tickets:1,meteredReceipts:3,intents:0}:before);
    assert.deepEqual(forwarded,enabled?['newTask','arm']:[]);
    const code = enabled?200:worker?403:404;
    assert.equal(result.status,code);
    assert.equal(approval.status,code);
    assert.equal(history.status,200);
    minimal(data,'newTask');
    assert.deepEqual(await via(owner,receipt(previous)),data);
    assert.deepEqual(await snapshot(db),after);
  });
}

test('V75 preflight failures, timeouts and withdrawn cohort never forward metering', async t=>{
  const {db,owner,org,newTask,seed,hooks,rpc} = await world(t);
  const {arm} = await seed();
  const before = await snapshot(db);
  rpc.length = 0;
  for (const [kind,code] of [['unavailable',503],['incomplete',503],['timeout',503]]) {
    hooks.after = async (op,result) => {
      if (op!=='usage') return result;
      if (kind==='incomplete') return {status:200,body:{provisioned:true}};
      if (kind==='timeout') {
        await new Promise(resolve=>setTimeout(resolve,7100));
        return result;
      }
      return {status:503,body:{code:'PT503'}};
    };
    await via(owner,newTask(),code);
    await via(owner,arm(),code);
    assert.deepEqual(await snapshot(db),before);
    t.diagnostic(kind+' newTask/arm '+code+' '+JSON.stringify(before));
  }
  delete hooks.after;
  await db.sql('UPDATE cv_recruit.rollout SET everyone=false WHERE stage=13');
  assert.ok(!(await via(owner,{op:'modules'})).stages.includes(13));
  await via(owner,newTask(),403);
  await via(owner,arm(),403);
  assert.equal(rpc.filter(op=>op==='newTask'||op==='arm').length,0);
  assert.deepEqual(await snapshot(db),before);
  assert.ok((await via(owner,{op:'tasks',org})).length);
});

test('V75 original task and arm receipts retain all non-billing dependencies and reveal no ticket', async t=>{
  const {db,owner,active,off,seed,close,session,hooks,rpc,team,org} = await world(t);
  const {previous,arm} = await seed();
  const approval = arm();
  await via(owner,approval);
  await team('outside','Another Team');
  const other = await session('outside',false);
  const before = await snapshot(db);
  active.worker = off.mf;
  await close(13);
  rpc.length=0;
  for(const cmd of [previous,approval]){
    const row = await via(owner,receipt(cmd));
    minimal(row,cmd.op);
    assert.deepEqual(await via(owner,receipt(cmd)),row);
    await via(other,receipt(cmd),403);
    await via(owner,{...receipt(cmd),org},400);
    await via(owner,cmd,404);
  }
  await via(owner,{op:'receipt',request:crypto.randomUUID()},403);
  await via(owner,{op:'receipt',request:'invalid'},400);
  await via(owner,{op:'receipt',request:previous.request},403,{'X-Workspace-Draft-Scope':other.scope});
  for(const extra of [{ticket:'internal'},{recorded:false},{at:'invalid'}]){
    hooks.after = (op,r) => op==='receipt'?{...r,body:{...r.body,...extra}}:r;
    await via(owner,receipt(approval),503);
  }
  delete hooks.after;
  for(const stage of [8,10,11,12,9]){
    await db.open();
    await close(stage);
    await via(owner,receipt(approval),403);
    if(stage===8 || stage===10) minimal(await via(owner,receipt(previous)),'newTask');
    else await via(owner,receipt(previous),403);
  }
  await db.open();
  await db.sql(`UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
  for(const cmd of [previous,approval]) await via(owner,receipt(cmd),403);
  assert.ok(!rpc.some(op=>['usage','newTask','arm','execute'].includes(op)));
  assert.deepEqual(await snapshot(db),before);
  t.diagnostic('receipt reads only '+JSON.stringify(before));
});

test('V75 prior member receipt unavailable to another member, after downgrade or removal',async t=>{
  const {db,owner,org,session,active,off,newTask,close} = await world(t);
  const {application} = await db.change('member','apply',{org});
  await db.change('owner','admit',{org,revision:3,id:application,access:'hr',human:true});
  const member = await session('member',false);
  const [{memberRef}] = await via(member,{op:'organizations'});
  const original = newTask();
  await db.post('member',original);
  const before = await snapshot(db);
  active.worker = off.mf;
  await close(13);
  minimal(await via(member,receipt(original)),'newTask');
  await via(owner,receipt(original),403);
  await db.change('owner','changeRole',{org,revision:4,id:memberRef,access:'viewer',human:true});
  await via(member,receipt(original),403);
  await db.change('owner','remove',{org,revision:5,id:memberRef,human:true});
  await via(member,receipt(original),403);
  assert.deepEqual(await snapshot(db),before);
});

test('V75 lost newTask response survives S13 closure, receipt timeout and retry without resubmission',async t=>{
  const {client,button,section,out} = await import('./p51-cloud-harness.mjs');
  const open = await client(t);
  const {db,owner,active,off,hooks,rpc} = await world(t);
  const before = await snapshot(db);
  let key;
  const codes = [];
  const {p,calls} = await open({session:owner,handle:async(r,cmd)=>{
    if(cmd.op==='newTask'){
      assert.equal(key,undefined);
      await via(owner,cmd);
      key=cmd.request;
      active.worker=off.mf;
      await r.abort('connectionfailed');
      return true;
    }
    if(cmd.op!=='receipt') return false;
    assert.equal(cmd.request,key);
    const res = await owner.visit('/api/recruitment',cmd);
    codes.push(res.status);
    const json = await res.json();
    if(res.ok) minimal(json,'newTask');
    await r.fulfill({status:res.status,json});
    return true;
  }});
  await p.locator('[data-capacity=ready]').waitFor();
  await section(p,'jobs');
  await p.locator('[data-job]').click();
  await p.locator('textarea[rows="6"]').fill('Isolated receipt');
  await button(p,'创建任务草稿').click();
  const check = button(p,'核对回执');
  await check.waitFor();
  const committed = await snapshot(db);
  assert.deepEqual(committed,{units:1,tasks:1,tickets:0,meteredReceipts:1,intents:0});
  hooks.after = async (op,r)=>{
    if(op==='receipt') await new Promise(resolve=>setTimeout(resolve,7100));
    return r;
  };
  await check.click();
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(
    b=>b.textContent==='核对回执' && !b.disabled));
  assert.deepEqual(codes,[503]);
  assert.deepEqual(await snapshot(db),committed);
  delete hooks.after;
  await check.click();
  await p.getByText(/已找到原操作记录/).waitFor();
  await p.screenshot({path:out+'/v75-recovered.png'});
  assert.deepEqual(codes,[503,200]);
  assert.equal(await check.count(),0);
  assert.equal(calls.filter(op=>op==='newTask').length,1);
  assert.equal(rpc.filter(op=>op==='newTask').length,1);
  assert.equal(await p.locator('[data-capacity=ready]').count(),0);
  await p.close();
  assert.deepEqual(await snapshot(db),committed);
  t.diagnostic(JSON.stringify({before,committed,codes,writes:1}));
});

test('V75 denied receipt hides the editor and warns against a second submission',async t=>{
  const {client,button,section,out} = await import('./p51-cloud-harness.mjs');
  const open = await client(t);
  const {db,org,owner} = await world(t);
  const {p,calls} = await open({session:owner,handle:async(r,cmd)=>{
    if(cmd.op!=='newTask')return false;
    await via(owner,cmd);
    await db.sql(`UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
    await r.abort('connectionfailed');
    return true;
  }});
  await p.locator('[data-capacity=ready]').waitFor();
  await section(p,'jobs');
  await p.locator('[data-job]').click();
  await button(p,'创建任务草稿').click();
  await button(p,'核对回执').click();
  await p.getByRole('alert').filter({hasText:/回执访问可能已受限.*勿重复提交/}).waitFor();
  await p.screenshot({path:out+'/v75-restricted.png'});
  await button(p,'English').click();
  await p.getByText(/Receipt access may be restricted.*Do not resubmit/).waitFor();
  assert.equal(await p.locator('[name=task-name]').count(),0);
  assert.equal(calls.filter(op=>op==='newTask').length,1);
  assert.equal((await snapshot(db)).units,1);
  await p.close();
});

for(const role of ['hr','admin']){
  test('V75 zero capability traffic for '+role+' across navigation, polls and fresh login',{timeout:110000},async t=>{
    const {client,button,section,press,confirm} = await import('./p51-cloud-harness.mjs');
    const open = await client(t);
    const {db,session,org,team,newTask,rpc} = await world(t);
    const second = await team('owner2','Maple Studio');
    for(const [id,lead] of [[org,'owner'],[second,'owner2']]){
      const {application} = await db.change(role,'apply',{org:id});
      await db.change(lead,'admit',{org:id,id:application,access:role,revision:3,human:true});
    }
    // Existing authorized task from the V75 service before the new gate.
    const historical = newTask();
    const {task} = await db.post(role,historical);
    await db.change(role,'activate',{org,task,revision:1,human:true});
    const before = await snapshot(db);
    rpc.length=0;
    const user = await session(role,false);
    const {p,calls} = await open({session:user});
    const trace = [];
    const monitor = (phase,requests=calls)=>{
      const count = (ops,key)=>ops.filter(op=>op===key).length;
      const row = [phase,count(requests,'taskAccess'),count(rpc,'taskAccess'),count(requests,'usage'),count(rpc,'usage')];
      assert.deepEqual(row.slice(1),[0,0,0,0],phase);
      trace.push(row);
    };
    const current = id=>p.locator('[data-current-org="'+id+'"]').waitFor();
    const unknown = ()=>p.locator('[data-capacity=unknown]').waitFor();
    await current(org);
    await unknown();
    monitor('enter');
    const moduleResponse = ()=>p.waitForResponse(r=>r.request().method()==='POST' &&
      r.request().postDataJSON().op==='modules' && r.status()===200);
    await moduleResponse();
    monitor('idle-poll');
    await Promise.all([moduleResponse(),p.evaluate(()=>window.dispatchEvent(new Event('focus')))]);
    await unknown();
    monitor('focus');
    await section(p,'people');
    await p.locator('[name=keyword]').waitFor();
    await section(p,'home');
    await unknown();
    monitor('return');
    await p.selectOption('[data-team]',second);
    await current(second);
    await unknown();
    await p.selectOption('[data-team]',org);
    await current(org);
    await unknown();
    monitor('teams');
    await section(p,'jobs');
    await p.locator('[data-job="'+historical.job+'"]').click();
    assert.ok(await button(p,'创建任务草稿').isDisabled());
    await p.getByRole('button',{name:/Check · 执行中/}).click();
    await press(p,'暂停任务');
    await button(p,'恢复任务').waitFor();
    confirm(p);
    await press(p,'取消任务');
    await p.getByText(/已取消/).first().waitFor();
    monitor('maintenance');
    await p.close();
    const logout = await user.visit('/api/account/logout',{});
    assert.ok([200,303].includes(logout.status));
    await logout.arrayBuffer();
    await via(user,{op:'organizations'},401);
    const again = await session(role,false);
    const fresh = await open({session:again});
    await fresh.p.locator('[data-capacity=unknown]').waitFor();
    await fresh.p.locator('[data-shortcut=newJob]').click();
    await fresh.p.fill('[name=title]','Member posting');
    await fresh.p.check('[data-choice=skills-react]');
    await press(fresh.p,'保存岗位');
    await fresh.p.getByText(/已保存/).first().waitFor();
    await fresh.p.close();
    monitor('relogin+save',fresh.calls);
    assert.equal(fresh.calls.filter(op=>op==='saveJob').length,1);
    assert.equal((await via(again,{op:'jobs',org})).filter(j=>j.title==='Member posting').length,1);
    assert.equal((await via(again,{op:'tasks',org})).find(row=>row.id===task).state,'cancelled');
    assert.deepEqual(await snapshot(db),before);
    assert.equal(rpc.filter(op=>['newTask','arm'].includes(op)).length,0);
    t.diagnostic(JSON.stringify({role,trace,before,after:await snapshot(db)}));
  });
}

test('receipt exception is confined to S13 for the two metered operations',()=>{
  const stages = [8,9,10,11,12,13];
  for(let mask=0; mask<64; mask++){
    const enabled = stages.filter((_,i)=>mask & (1<<i));
    for(const op of Object.keys(commands)){
      const required = op==='arm' ? [8,9,10,11,12] : [9,11,12];
      if(op==='arm'||op==='newTask'){
        const business = required.every(n=>enabled.includes(n));
        assert.equal(permitsReceipt(enabled,op),business);
        assert.equal(permits(enabled,op),business && enabled.includes(13));
      }else{
        assert.equal(permitsReceipt(enabled,op),permits(enabled,op),op);
      }
    }
  }
});
