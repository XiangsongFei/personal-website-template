import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as id} from 'node:crypto';
import {fixture} from './company/translation-fixture.mjs';
import {digestText} from '../lib/company/translation-fields.ts';

test('editor-only, default off, no borrowing identity or any personal/recruitment settings',async t=>{
  const f=fixture(t),q=await f.suggest();
  const send=async()=> (await f.send(q)).status;
  assert.equal((await f.send(q,id())).status,403);
  f.team.role='hr';assert.equal(await send(),403);
  f.team.role='owner';
  for(const settings of [undefined,'{',...[
    {actor:id()},{org:id()},{epoch:2},{until:1},{cap:0},{mode:'provider'},
  ].map(p=>JSON.stringify({...f.config,...p}))]){
    f.env.ECV_COMPANY_TRANSLATION=settings;
    assert.equal(await send(),403);
    assert.equal((await f.send(f.command('load'))).body.translation,undefined);
  }
  assert.equal(f.calls.length,0);
});
test('eligible body only, separate usage, acknowledgment bound to exact text, no autosave',async t=>{
  const f=fixture(t),q=await f.suggest();
  const {status,body}=await f.send(q);
  assert.equal(status,200);
  assert.equal(body.mode,'synthetic');
  assert.deepEqual(f.calls,[{text:q.text,source:'zh',target:'en',mode:'translate',section:'introduction',limit:1800}]);
  assert.equal(f.rows()[0].input_tokens,42);
  assert.equal(f.rows()[0].output_tokens,12);
  assert.ok(!JSON.stringify(f.rows()).includes(q.text));
  const check={...q,action:'checkTranslation',suggestionDigest:await digestText(body.text)};
  assert.equal((await f.send({...check,suggestionDigest:q.targetDigest})).status,409);
  assert.equal((await f.send(check)).body.verified,q.request);
  f.team.role='viewer';assert.equal((await f.send(check)).status,403);
  f.team.role='owner';f.restart();
  const view=(await f.send(f.command('load'))).body;
  assert.deepEqual([view.version,view.calls,view.draft],[1,0,f.draft]);
  assert.equal((await f.save()).status,200);
  assert.equal((await f.send(check)).status,409);
  assert.equal(f.calls.length,1);
});
test('stable item IDs, both directions, no hidden fields, site or arbitrary bodies',async t=>{
  const f=fixture(t),[p,c]=f.draft.items;
  const q=await f.suggest();
  for(const wrong of [{item:id()},{item:p.id,field:'background'},{item:c.id,field:'detail'},
    {field:'contact'},{field:'team'},{field:'logo'},{field:'link'},{field:'unknown'},
    {target:'zh'},{source:'other'},{targetDigest:'0'.repeat(64)},{sourceDigest:'0'.repeat(64)},
    {siteId:id()},{binding:null},{text:''},{text:'花'.repeat(1401)},{text:'email@example.invalid'},
    {text:'链接 https://demo.invalid/'},{text:'hello +1 222 333 4444'},{text:'data:image/png;base64,abc'}]){
    assert.equal((await f.send({...q,...wrong})).status,400,JSON.stringify(wrong));
  }
  assert.equal(f.calls.length,0);
  for(const [item,field] of [[p.id,'detail'],[c.id,'background']]){
    const reply=await f.send(await f.suggest({item,field,source:'en',target:'zh',text:'Garden study'}));
    assert.equal(reply.body.text,'花园研究');
  }
  assert.equal(f.rows().length,2);
  f.draft.en.introduction='Existing';await f.save();
  assert.equal((await f.send({...q,expected:2,targetDigest:await digestText('Existing')})).status,400);
  assert.equal(f.calls.length,2);
});
test('concurrent requests, unknown outcome held across restart, no automatic retry or release',async t=>{
  const f=fixture(t),q=await f.suggest();
  f.env.ECV_COMPANY_TRANSLATION=JSON.stringify({...f.config,cap:1});
  const hold=Promise.withResolvers(),started=Promise.withResolvers();
  f.adapter.reply=()=>{started.resolve();return hold.promise;};
  const waiting=f.send(q);
  await started.promise;
  assert.equal((await f.send({...q,request:id()})).status,409);
  assert.equal((await f.send({...q,request:id(),text:'新内容'})).status,429);
  hold.reject(new Error('synthetic disconnect'));
  assert.equal((await waiting).status,503);
  f.restart();
  assert.equal((await f.send(q)).status,409);
  assert.equal(f.calls.length,1);
  assert.equal(f.rows()[0].status,'unknown');
  assert.equal(f.rows()[0].input_tokens,null);
});
test('late role loss, concurrent draft revision and ungrounded numbers are rejected',async t=>{
  const f=fixture(t);
  f.adapter.reply=()=>{f.team.role='viewer';return 'Garden';};
  assert.equal((await f.send(await f.suggest())).status,403);
  f.team.role='owner';
  f.adapter.reply=()=> 'Garden 33';
  assert.equal((await f.send(await f.suggest({text:'花园'}))).status,503);
  f.adapter.reply=async()=>{await f.save();return 'Trees';};
  assert.equal((await f.send(await f.suggest({text:'树木'}))).status,409);
});
test('stale tab cannot cross a mode or epoch change, even for a still-authorized editor',async t=>{
  const f=fixture(t);
  for(const mismatch of [{translationMode:'provider'},{epoch:2}]){
    assert.equal((await f.send(await f.suggest(mismatch))).status,409);
  }
  assert.equal(f.calls.length,0);
});
test('translation caps stay with the company, UTF-8 input limit and prior target remain binding',async t=>{
  const f=fixture(t),g=fixture(t);
  f.env.ECV_COMPANY_TRANSLATION=JSON.stringify({...f.config,cap:1});
  const q=await f.suggest({text:'树'.repeat(1400)});
  assert.equal((await f.send(q)).status,200);
  assert.equal((await f.send(await f.suggest())).status,429);
  assert.equal((await g.send(q)).status,404);
  assert.equal((await g.send(await g.suggest())).status,200);
  assert.equal(g.rows().length,1);
  assert.equal(f.rows().length,1);
  assert.notEqual(g.rows()[0].request,f.rows()[0].request);
});
