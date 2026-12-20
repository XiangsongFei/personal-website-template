import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {managedMode,managedOrigin} from '../lib/site/managed-product.ts';
import {privateTextHistoryPath as path} from '../lib/history/v41-contract.ts';
import {env,setup} from './fixtures/product-text.mjs';

const secret=randomBytes(32).toString('hex');
const bindings={...env,USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:secret};
const requestId=randomUUID(),rowId=randomUUID();
const account='user-a@example.invalid',other='user-b@example.invalid';
const cmd=(target,operation='list',options={})=>
  ({target,section:'introduction',operation,source_revision:null,basis:null,request_id:null,...options});
const content=text=>({schema_version:1,entries:[{id:rowId,position:0,translations:{en:text}}]});
async function fixture(t,enable){
  let harness,restores=0, calls=0;
  const nonces=new Set();
  harness=await setup(t,Date.now,{bindings:{...bindings,...enable?{USERS_PRIVATE_TEXT_HISTORY:'private-text-v1'}:{}},
    async invoke(req,auth,operation){
      assert.equal(req.url,managedOrigin+'/rest/v1/rpc/ecv_account_text_v1');
      assert.equal(req.headers.has('cookie'),false);
      const {payload,proof}=await req.json();
      assert.equal(proof,createHmac('sha256',secret).update(payload).digest('hex'));
      const {v,project,uid,sid,nonce,op,args}=JSON.parse(payload);
      const actor=auth.principal(req);
      assert.equal(v,1);assert.equal(project,env.USERS_PROJECT_REF);
      assert.equal(uid,actor.id);assert.equal(sid,actor.sid);
      assert.ok(!nonces.has(nonce));nonces.add(nonce);
      if(op!=='private_text_history')return operation(new Request('https://users.resume.example.invalid/rpc/'+op,
        {method:'POST',headers:req.headers,body:JSON.stringify(args)}),'/rpc/'+op);
      calls++;
      const {target,section,operation:action}=args;
      if(!harness.allowed.has(sid)||harness.sites.get(uid)!==target)return Response.json({code:'42501'},{status:403});
      const row={siteId:target,section};
      if(action==='list')return Response.json({...row,items:[{revision:3,savedAt:'2026-12-17T12:00:00Z'}],next:null});
      if(action==='compare')return Response.json({...row,revision:args.source_revision,content:content('old'),
        currentRevision:3,currentContent:content('new')});
      assert.equal(action,'restore');assert.equal(args.source_revision,1);assert.equal(args.basis,3);
      restores++;
      return Response.json({...row,state:'restored',requestId:args.request_id,sourceRevision:1,revision:4});
    }});
  return {...harness,historyCount:()=>calls,restoreCount:()=>restores};
}
test('V41 private history is closed by default; login still works',async t=>{
  const f=await fixture(t,false),a=f.client();
  await a.login(account);
  assert.equal((await a.visit(path,cmd(randomUUID()))).status,404);
  assert.equal(f.historyCount(),0);
});
test('actual Worker requires scope and same origin; signed candidate calls remain owner-bound',async t=>{
  const f=await fixture(t,true),a=f.client(),b=f.client();
  const scope=await a.login(account);await b.login(other);
  const [target]=f.sites.values();
  const noSession=await f.client().visit(path,cmd(target));
  assert.equal(noSession.status,401);
  assert.equal((await a.visit(path,cmd(target),'POST',{'X-Workspace-Draft-Scope':'wrong'})).status,409);
  assert.equal((await a.visit(path,cmd(target),'POST',{Origin:'https://wrong.invalid'})).status,403);
  assert.equal((await a.visit(path.toUpperCase(),cmd(target))).status,404);
  assert.equal(f.historyCount(),0);
  const list=await a.visit(path,cmd(target));
  assert.equal(list.status,200);
  assert.equal(list.headers.get('Cache-Control'),'private, no-store');
  assert.equal(list.headers.get('X-Workspace-Draft-Scope'),scope);
  assert.equal((await list.json()).items[0].revision,3);
  assert.equal((await b.visit(path,cmd(target))).status,403);
  const compared=await a.visit(path,cmd(target,'compare',{source_revision:1}));
  assert.equal(compared.status,200);
  assert.equal((await compared.json()).currentRevision,3);
  assert.equal(f.restoreCount(),0);
  const restored=await a.visit(path,cmd(target,'restore',{source_revision:1,basis:3,request_id:requestId}));
  assert.equal(restored.status,200);
  assert.equal((await restored.json()).requestId,requestId);
  assert.equal(f.restoreCount(),1);
});

test('history page uses verified native site and leaves old UI when disabled',async t=>{
  const enabled=await fixture(t,true),disabled=await fixture(t,false);
  const a=enabled.client(),b=disabled.client();
  await a.login(account);await b.login(account);
  const page=await a.visit('/dashboard/history');
  assert.equal(page.status,200);
  const scopedHistory=/显示本账户的栏目保存版本|Search section versions by date or title/;
  assert.match(await page.text(),scopedHistory);
  const original=await b.visit('/dashboard/history');
  assert.equal(original.status,200);
  assert.doesNotMatch(await original.text(),scopedHistory);
  assert.equal(enabled.historyCount(),0);
});
