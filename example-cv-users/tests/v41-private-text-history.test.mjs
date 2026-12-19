import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPrivateTextHistoryClient} from '../lib/history/v41-client.ts';
import {historyCommand,privateTextHistoryPolicy as policy} from '../lib/history/v41-contract.ts';

const id='00000000-0000-4000-8000-000000000001';
const target='00000000-0000-4000-8000-000000000002';
const foreign='00000000-0000-4000-8000-000000000003';
const request='00000000-0000-4000-8000-000000000004';
const section='introduction',scope='synthetic-workspace-scope';
const draft=(zh,en)=>({schema_version:1,entries:[{id,position:0,translations:{zh,en}}]});
const old=draft('旧版','Original'),current=draft('新版','New');
const cmd=(operation,mixed={})=>({target,section,operation,source_revision:null,basis:null,request_id:null,...mixed});
const comparison={siteId:target,section,revision:1,content:old,currentRevision:2,currentContent:current};
const restore=cmd('restore',{request_id:request,basis:2,source_revision:1});
const response=(body,status=200,responseScope=scope)=>Response.json(body,{status,headers:{'X-Workspace-Draft-Scope':responseScope}});
const receipt={siteId:target,section,state:'restored',requestId:request,revision:3,sourceRevision:1};
const sql=readFileSync(new URL('../supabase/candidates/admin-history/history.sql',import.meta.url),'utf8');

test('supports an owner revision list and validates descending pagination',()=>{
  const items=Array.from({length:20},(_,i)=>({revision:30-i,savedAt:'2026-12-17T12:00:00Z'}));
  const page={siteId:target,section,items,next:11};
  assert.deepEqual(policy.readReply(page,historyCommand(cmd('list'))),page);
  assert.throws(()=>policy.readReply({...page,next:12},cmd('list')));
  assert.throws(()=>policy.readReply({...page,items:[items[0],items[0]],next:null},cmd('list')));
  assert.throws(()=>policy.readReply(page,cmd('list',{source_revision:30})));
});
test('restore cannot target live publication, insert content, restore present/future, or use an unsafe revision',()=>{
  for(const mixed of [{section:'publication'},{section:'files'},{content:old},{basis:1},
    {request_id:null},{source_revision:0},{basis:Number.MAX_SAFE_INTEGER},{target:'bad-id'}])
    assert.throws(()=>historyCommand({...restore,...mixed}));
});
test('owner and both revisions bind the validated comparison receipt',()=>{
  const command=cmd('compare',{source_revision:1});
  assert.equal(policy.readReply(comparison,command),comparison);
  for(const mixed of [{siteId:foreign},{revision:2},{currentRevision:0},{currentContent:{}}])
    assert.throws(()=>policy.readReply({...comparison,...mixed},command));
});
test('restored receipt is bound to source, request, basis, and site; unchanged is explicit',()=>{
  assert.equal(policy.readReply(receipt,restore),receipt);
  for(const mixed of [{siteId:foreign},{sourceRevision:2},{requestId:foreign},{revision:4}])
    assert.throws(()=>policy.readReply({...receipt,...mixed},restore));
  assert.equal(policy.readReply({...receipt,state:'unchanged',revision:2},restore).state,'unchanged');
  assert.throws(()=>policy.readReply({...receipt,state:'unchanged'},restore));
});
test('user-confirmable bilingual comparison and exact replay of an unconfirmed restore',async()=>{
  const requests=[];
  const client=createPrivateTextHistoryClient(scope,target,section,async(path,init)=>{
    assert.equal(path,'/api/sites/history/private-text-v1');
    assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');
    assert.equal(init.headers['X-Workspace-Draft-Scope'],scope);
    const command=JSON.parse(init.body);requests.push(command);
    if(command.operation==='compare')return response(comparison);
    if(requests.length===2)throw Error('socket disconnected');
    return response(receipt);
  });
  const compared=await client.compare(1);
  assert.deepEqual(compared.changes.map(({locale,before,after})=>[locale,before,after]),
    [['zh','新版','旧版'],['en','New','Original']]);
  const attempt=client.prepareRestore(compared.raw,request);
  await assert.rejects(()=>client.restore(attempt),/socket disconnected/);
  assert.deepEqual(await client.restore(attempt),receipt);
  assert.deepEqual(requests,[cmd('compare',{source_revision:1}),restore,restore]);
});
test('working scope must be unchanged on the same successful HTTP response',async()=>{
  const other=createPrivateTextHistoryClient(scope,target,section,async()=>response(comparison,200,'other-scope'));
  await assert.rejects(()=>other.compare(1),/WORKSPACE_CHANGED/);
  await assert.rejects(()=>other.restore({...restore,target:foreign}),/WORKSPACE_CHANGED/);
});
test('SQL fragment uses V41 actor, owner-bound immutable rows, and shared optimistic-lock save',()=>{
  assert.match(sql,/SECURITY DEFINER SET search_path=''/);
  assert.match(sql,/u uuid:=cv_product_private.actor\(\)/);
  assert.match(sql,/WHERE owner_id=u AND site_id=target AND section=k AND rev=source_rev/);
  assert.match(sql,/cv_product_private.save\(target,k,request_id,basis,v/);
  assert.doesNotMatch(sql,/\b(?:CREATE TABLE|INSERT INTO|UPDATE cv_|DELETE FROM|publications|site_data)\b/i);
});
