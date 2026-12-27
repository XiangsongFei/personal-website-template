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
    const data={modules:{stages,duty:null},organizations:rows,jobs:[job],tasks:[],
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
