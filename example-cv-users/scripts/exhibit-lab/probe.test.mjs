import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {configuration,check,switchPlan} from './probe.mjs';

test('local workerd only, synthetic private target, named service bindings and wrong-version control',async t=>{
 const config=configuration(),id=randomUUID();
 assert.equal(new Set(config.services.map(x=>x.service)).size,1);
 const opts={compatibilityDate:'2026-08-15',modules:true,outboundService(){throw Error('NO_NETWORK')}};
 const testBindings=Object.fromEntries(config.services.map(({binding,service,entrypoint})=>[binding,{name:service,entrypoint}]));
 const mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',port:0,workers:[
  {...opts,name:'ecv-private-binding-lab',scriptPath:fileURLToPath(new URL('./target.mjs',import.meta.url)),bindings:{LAB_VERSION:{id}}},
  {...opts,name:'local-only',serviceBindings:testBindings,script:'export default {fetch(){throw Error("RPC_ONLY")}}'}
 ]}));
 t.after(()=>mf.dispose());
 const b=await mf.getBindings('local-only');
 assert.deepEqual(await check(b,id),['Commissioning','Recovery','Withdrawal','MediaWindow','MediaOwner']);
 await assert.rejects(check(b,randomUUID()),/RESPONSE_MISMATCH/);
 await assert.rejects(check({...b,Recovery:b.MediaWindow},id),/RESPONSE_MISMATCH/);
 const page=await mf.dispatchFetch('https://probe.invalid/');
 assert.equal(page.status,404);assert.equal(await page.text(),'');
});
test('a single failing or unavailable cutover requirement blocks the handoff',()=>{
 const ok={status:200,sameText:true,fictional:true};
 const q={controlOutsideRestore:true,writerFenced:true,legacyRouteClosed:true,noCache:true,
  primaryAndWitnessAgree:true,stopBound:true,seq:3,minimum:3,state:'live',version:9,zh:ok,en:ok};
 assert.equal(switchPlan(q),'MAC_REVIEW_ONLY');
 for(const k of Object.keys(q))assert.equal(switchPlan({...q,[k]:undefined}),'HOLD',k);
 for(const d of [{seq:2},{state:'stopped'},{zh:{...ok,sameText:false}},{en:{...ok,status:404}}])
  assert.equal(switchPlan({...q,...d}),'HOLD');
 assert.equal(switchPlan({...q,state:'held'}),'CLOSED_RECHECK');
});
