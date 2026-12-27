import assert from 'node:assert/strict';
import test from 'node:test';
import { facts as baseFacts, fixture } from './fixture.mjs';

// Avoid confusing an explicitly selected SQL job skill with infrastructure copy.
const facts = { ...baseFacts, skills: ['react'] };
import { setup } from './worker.mjs';

const write = (op, fields) => ({ op, ...fields, request: crypto.randomUUID() });
const receipt = cmd => ({ op: 'receipt', request: cmd.request });
async function call(actor, cmd, code = 200) {
  const response = await actor.visit('/api/recruitment', cmd);
  assert.equal(response.status, code, cmd.op + ' returned ' + response.status);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const result = await response.json();
  if (code !== 200) assert.deepEqual(result, { unavailable: true });
  return result;
}
async function counts(db) {
  return JSON.parse(await db.sql(`SELECT json_build_object(
    'tasks',(SELECT count(*) FROM cv_recruit.tasks),
    'units',(SELECT count(*) FROM cv_recruit.usage),
    'allowance',(SELECT sum(allowance) FROM cv_recruit.limits),
    'tickets',(SELECT count(*) FROM cv_recruit.tickets),
    'receipts',(SELECT count(*) FROM cv_recruit.receipts WHERE action IN ('newTask','arm')),
    'usedTickets',(SELECT count(*) FROM cv_recruit.tickets WHERE used IS NOT NULL),
    'intents',(SELECT count(*) FROM cv_recruit.intents))`));
}
async function isolated(t) {
  const db = await fixture(t);
  assert.equal(await db.sql("SELECT position('taskAccess' in prosrc)=0 FROM pg_proc WHERE oid='cv_recruit.run(jsonb)'::regprocedure"),'t');
  const rpc = [];
  const site = {
    ...db,
    wire(path, method, body, token) {
      if (path === '/rpc/ecv_recruitment_v1') rpc.push(JSON.parse(body.payload).args.op);
      return db.wire(path, method, body, token);
    },
  };
  const on = await setup(t, undefined, site);
  const off = await setup(t, '8,9,10,11,12', site);
  const active = { worker: on.mf };
  await db.open();
  const login = (tag, signup = false) => on.session(tag, signup, () => active.worker);
  for (const duty of ['review','operations']) {
    const {id} = await db.account(duty);
    await db.sql(`INSERT INTO cv_recruit.staff VALUES('${id}','${duty}',now()+interval '1 hour')`);
  }
  async function company(tag, state) {
    const {org} = await db.change(tag,'createOrg',{name:'Example '+state});
    await db.change(tag,'submitOrg',{org,revision:1});
    if (state !== 'pending') await db.change('review','approve',{org,revision:2,human:true});
    if (state === 'expired') await db.sql(`UPDATE cv_recruit.orgs SET expires=now()-interval '1 second' WHERE id='${org}'`);
    return org;
  }
  const org = await company('owner','verified');
  const owner = await login('owner');
  const {id:job} = await db.change('owner','saveJob',{org,title:'Engineer',revision:0,spec:facts});
  // Only pre-existing V75 records are seeded directly. All candidate actions
  // below must pass through the compiled Worker, including stale submissions.
  await db.sql(`INSERT INTO cv_recruit.limits VALUES('team:${org}',20,2,now()+interval '1 hour',1)`);
  const taskFields = {org,job,jobRevision:1,title:'Existing',jd:'Local test'};
  const creation = write('newTask',taskFields);
  const {task} = await db.post('owner',creation);
  await db.change('person','saveDraft',{spec:facts,revision:0});
  await db.change('person','publishCard',{preview:facts,show:Object.keys(facts),revision:1,
    consentVersion:1,search:true,contact:true,agree:true});
  const [card] = (await db.post('owner',{op:'browse',org,page:0})).items;
  const target = {org,task,id:card.id,version:card.revision,human:true};
  const approval = write('arm',{...target,revision:2});
  async function admit(role) {
    const {application:id} = await db.change(role,'apply',{org});
    const [{revision}] = await db.post('owner',{op:'organizations'});
    await db.change('owner','admit',{org,revision,id,access:role,human:true});
    return login(role);
  }
  return {db,active,on,off,login,company,admit,rpc,owner,org,task,job,creation,taskFields,target,approval};
}
function minimal(row,op) {
  assert.deepEqual(Object.keys(row).sort(),['at','operation','recorded']);
  assert.equal(row.recorded,true);
  assert.equal(row.operation,op);
  assert.ok(Number.isFinite(Date.parse(row.at)));
}

test('V76 nine identities, four independent S13 states: no metered requests forwarded', {timeout:210000}, async t=>{
  const {db,active,on,off,login,company,admit,rpc,owner,org,task,creation,approval,taskFields} = await isolated(t);
  await db.change('owner','activate',{org,task,revision:1,human:true});
  const pending = await company('pending','pending');
  const expired = await company('expired','expired');
  const people = {owner,admin:await admit('admin'),hr:await admit('hr'),viewer:await admit('viewer'),
    pending:await login('pending'),expired:await login('expired'),person:await login('person'),
    review:await login('review'),operations:await login('operations')};
  for (const [role,c] of Object.entries(people)) {
    const rows = await call(c,{op:'organizations'});
    if (['review','operations','person'].includes(role)) assert.equal(rows.length,0);
    else if (role==='pending'||role==='expired') assert.equal(rows[0].state,role);
    else assert.equal(rows[0].role,role);
  }
  const before = await counts(db);
  assert.deepEqual(before,{tasks:1,units:1,allowance:20,tickets:0,receipts:1,usedTickets:0,intents:0});
  for (const worker of [true,false]) for (const database of [true,false]) {
    active.worker = worker ? on.mf : off.mf;
    if (database) await db.open();
    else await db.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=13');
    assert.equal((await call(owner,{op:'modules'})).stages.includes(13),worker && database);
    rpc.length = 0;
    const results = {};
    for (const [role,c] of Object.entries(people)) {
      const companyId = role==='pending' ? pending : role==='expired' ? expired : org;
      const create = write('newTask',{...taskFields,org:companyId});
      const arm = {...approval,org:companyId,request:crypto.randomUUID()};
      await Promise.all([call(c,create,404),call(c,arm,404)]);
      results[role] = [404,404];
    }
    await call(owner,creation,404);
    assert.deepEqual(rpc,[]);
    const after = await counts(db);
    assert.deepEqual(after,before);
    minimal(await call(owner,receipt(creation)),'newTask');
    t.diagnostic(JSON.stringify({worker,database,results,before,after,forwarded:0}));
  }
});

test('V76 activation, pause, resume, edit and cancel never add units or tickets',async t=>{
  const {owner,org,task,db,rpc,creation} = await isolated(t);
  const before = await counts(db);
  const action = async (op,revision,fields,state)=>{
    const row = await call(owner,write(op,{org,task,revision,...fields}));
    assert.equal(row.state,state);
    assert.equal(row.revision,revision+1);
    assert.deepEqual(await counts(db),before);
  };
  await action('editTask',1,{jd:'Updated existing draft'},'draft');
  await action('activate',2,{human:true},'active');
  assert.equal((await call(owner,{op:'usage',org})).active,1);
  await action('stopTask',3,{},'paused');
  assert.equal((await call(owner,{op:'usage',org})).active,0);
  await action('resumeTask',4,{},'active');
  assert.equal((await call(owner,{op:'usage',org})).active,1);
  await action('cancelTask',5,{human:true},'cancelled');
  assert.equal((await call(owner,{op:'usage',org})).active,0);
  minimal(await call(owner,receipt(creation)),'newTask');
  assert.ok(!rpc.some(op=>['arm','newTask'].includes(op)));
  t.diagnostic(JSON.stringify({before,after:await counts(db),activeSlots:[1,0,1,0]}));
});

test('V76 already charged ticket can only be executed once, without new metering',async t=>{
  const {db,active,off,owner,org,task,rpc,approval,target,admit} = await isolated(t);
  await db.change('owner','activate',{org,task,revision:1,human:true});
  const issued = await db.post('owner',approval);
  const before = await counts(db);
  assert.equal(before.tickets,1);
  assert.equal(before.units,2);
  const admin = await admit('admin');
  const submit = write('execute',{...target,revision:issued.revision,ticket:issued.ticket});
  active.worker = off.mf;
  await db.sql('UPDATE cv_recruit.rollout SET enabled=false,everyone=false WHERE stage=13');
  await call(owner,approval,404);
  minimal(await call(owner,receipt(approval)),'arm');
  await call(admin,receipt(approval),403);
  await call(admin,submit,403);
  await call(owner,{...submit,ticket:crypto.randomUUID()},403);
  assert.deepEqual(await counts(db),before);
  const [a,b] = await Promise.all([call(owner,submit),call(owner,submit)]);
  assert.deepEqual(a,b);
  await call(owner,{...submit,request:crypto.randomUUID()},409);
  const after = await counts(db);
  assert.deepEqual(after,{...before,usedTickets:1,intents:1});
  assert.ok(!rpc.some(op=>['arm','newTask'].includes(op)));
  t.diagnostic(JSON.stringify({before,after}));
});

test('V76 bilingual maintenance UI, old lost reply, owner ledger and revoked membership', {timeout:145000}, async t=>{
  const {client,button,press,section,confirm,fit,out} = await import('./p51-cloud-harness.mjs');
  const open = await client(t);
  const {db,rpc,owner,org,admit,task,creation,job} = await isolated(t);
  await db.change('owner','activate',{org,task,revision:1,human:true});
  const before = await counts(db);
  const {p,calls,load} = await open({session:owner});
  p.on('pageerror',e=>t.diagnostic('browser error '+e.name+': '+e.message.slice(0,130)));
  const notice = p.locator('[data-task-hold]');
  await notice.waitFor();
  assert.match(await notice.innerText(),/新建招聘任务和申请联系确认暂未开放/);
  await p.locator('.capacity-facts').waitFor();
  // A V75 write committed, but its browser never saw the reply. Restore the
  // same scoped request key, not the command, and reconcile on the new page.
  await p.evaluate(([key,request])=>sessionStorage.setItem(key,request),
    ['enterprise:unconfirmed:'+owner.scope,creation.request]);
  await load();
  await press(p,'核对回执');
  await p.getByText(/已找到原操作记录/).waitFor();
  assert.equal(calls.filter(x=>x==='receipt').length,1);
  await section(p,'jobs');
  await p.locator('[data-job="'+job+'"]').click();
  await p.getByText(/职位说明预览/).waitFor();
  assert.equal(await p.locator('[name=task-name]').count(),0);
  assert.equal(await p.locator('textarea[rows="6"]').isEditable(),false);
  const checkHidden = async () => {
    assert.equal(await p.getByRole('button',{name:/^(新任务|创建任务草稿|确认复核并申请执行票|New task|Create task draft|Confirm review and prepare approval)$/}).count(),0);
    assert.doesNotMatch(await p.locator('main').innerText(),/\b(S13|SQL|Worker|RPC|taskAccess)\b/);
  };
  await checkHidden();
  await p.getByRole('button',{name:/Existing · 执行中/}).click();
  await press(p,'单独复核');
  await button(p,'返回列表').waitFor();
  await p.locator('article[data-person] details[open]').first().waitFor();
  await checkHidden();
  for(const [locale,language] of [['zh','中文'],['en','English']]){
    const switcher = p.locator('.enterprise-top button').filter({hasText:language});
    if (await switcher.getAttribute('aria-pressed') !== 'true') await switcher.click();
    assert.equal(await switcher.getAttribute('aria-pressed'),'true');
    assert.match(await notice.innerText(),locale==='zh'?/仍可查看、暂停或取消/:/temporarily unavailable/);
    await checkHidden();
    for(const width of [320,390,1440]){
      await fit(p,locale,width);
      if(width!==320){
        await p.evaluate(()=>window.scrollTo(0,0));
        await p.screenshot({path:out+'/v76-'+locale+'-'+width+'.png'});
      }
    }
  }
  await press(p,'中文');
  await press(p,'返回列表');
  await press(p,'暂停任务');
  await button(p,'恢复任务').waitFor();
  confirm(p);
  await press(p,'取消任务');
  await p.getByText(/已取消/).first().waitFor();
  assert.ok(!calls.some(x=>['newTask','arm','taskAccess'].includes(x)));
  await p.close();
  const hr = await admit('hr');
  const [{memberRef}] = await call(hr,{op:'organizations'});
  const member = await open({session:hr});
  await member.p.locator('[data-capacity=unknown]').waitFor();
  await member.p.locator('[data-task-hold]').waitFor();
  assert.equal(await member.p.locator('.capacity-facts').count(),0);
  await member.p.locator('[data-shortcut=newJob]').click();
  await member.p.fill('[name=title]','Permitted role');
  await member.p.check('[data-choice=skills-react]');
  await press(member.p,'保存岗位');
  await member.p.getByText(/岗位已保存/).first().waitFor();
  assert.equal(member.calls.filter(x=>x==='saveJob').length,1);
  assert.ok(!member.calls.some(x=>['taskAccess','usage','newTask','arm'].includes(x)));
  await member.p.close();
  assert.equal((await call(owner,{op:'jobs',org})).filter(j=>j.title==='Permitted role').length,1);
  await call(hr,{op:'usage',org},403);
  await call(hr,receipt(creation),403);
  const [{revision}] = await db.post('owner',{op:'organizations'});
  await db.change('owner','remove',{org,id:memberRef,revision,human:true});
  await call(hr,{op:'tasks',org},403);
  assert.deepEqual(await counts(db),before);
  assert.ok(!rpc.some(x=>['taskAccess','arm','newTask'].includes(x)));
});

test('V76 authorized manual proposal and personal support keep their own controls, never task metering', async t=>{
  const {db,owner,org,target,rpc,login} = await isolated(t);
  const before = await counts(db);
  const cmd = write('propose',{org,id:target.id,revision:target.version,human:true});
  const proposal = await call(owner,cmd);
  assert.deepEqual(await call(owner,cmd),proposal);
  await call(owner,{...cmd,request:crypto.randomUUID()},409);
  const user = await login('person');
  const support = write('report',{subject:'consent'});
  const response = await call(user,support);
  assert.deepEqual(await call(user,support),response);
  assert.equal((await call(user,{op:'usage'})).support.used,1);
  assert.equal((await call(owner,{op:'usage',org})).used,before.units);
  await call(user,{op:'desk'},403);
  const desk = await call(await login('operations'),{op:'desk'});
  assert.equal(desk.cases.length,1);
  assert.ok(!rpc.some(op=>['arm','newTask','taskAccess'].includes(op)));
  assert.deepEqual(await counts(db),{...before,intents:1});
});
