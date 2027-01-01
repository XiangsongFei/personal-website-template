import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {accountThird,providerHandoff,signingBytes} from '../scripts/host/provider-accounting.mjs';

function sample(){
 const api=Array.from({length:32},(_,i)=>({batch:'third',org:'fictional',model:'offline',task:i===0?'check':'draft',
  attempt:'a-'+i,request:i===2?'q-1':'q-'+i,fingerprint:'f-'+i,providerRef:'p-'+i,hold:100000000,
  state:['observed','failed','unusable','unknown','pending','reserved','rejected'][i]??'observed'}));
 delete api[3].providerRef;
 const workspace=[{...api[0],hold:120000000},{...api[1],hold:224528000}];
 return {batch:'third',calls:32,held:3544528000,sealed:true,apiHeld:3200000000,
  workspaceHeld:344528000,api,workspace,preflights:['a-0'],receipts:[]};
}
function receipt(x){
 return {...x,receipt:'r-'+x.attempt,evidence:'e-'+x.attempt,billed:1234,currency:'USD',final:true,granularity:'request'};
}
const slot={schema:'ecv-fourth-slot-v1',prior:null};
function example(book){
 // Ephemeral, in-memory test identity. No production signing capability.
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const statement={purpose:'ecv.mac.third-review.fourth-batch.v1',batchId:randomUUID(),
  accountedDigest:accountThird(book).accountedDigest,approvedNanoUSD:5000000000,requestLimit:100,
  allAttemptsChecked:true,booksChecked:true,duplicatesChecked:true,unknownsRetained:true,noOutstandingMismatch:true,
  dispatchPaused:true,singleBatchConfirmed:true,approved:true,enabled:true};
 const signed=(s=statement)=>({statement:s,signature:sign(null,signingBytes(s),privateKey).toString('base64')});
 return {statement,publicKey,signed};
}

test('aggregate cannot open the next slot, alter historical cap or turn holds into charges',()=>{
 const out=accountThird();
 assert.equal(out.reason,'DETAIL_REQUIRED');
 assert.equal(out.historical.originalCapNanoUSD,3000000000);
 assert.equal(out.historical.approvedNanoUSD,3550000000);
 assert.equal(out.historical.occupiedNanoUSD,3544528000);
 assert.equal(out.historical.unallocatedNanoUSD,5472000);
 assert.equal(out.mayDispatch,false);
 assert.equal(out.providerBatch,undefined);
});
test('preflight, failed dispatch, retry, possible overlap and unresolved charges remain fully held',()=>{
 const input=sample(),copy=structuredClone(input),out=accountThird(input);
 assert.equal(out.status,'HOLD');
 assert.equal(out.businessAttempts,31);assert.equal(out.preflights,1);
 assert.equal(out.distinctRequests,31);assert.equal(out.attemptsBeyondFirst,1);
 assert.equal(out.states.failed,1);assert.equal(out.unknown,3);assert.equal(out.possibleDuplicates,1);
 assert.equal(out.releasedNanoUSD,0);assert.equal(out.actualTotalNanoUSD,null);assert.equal(out.verifiedSubtotalNanoUSD,null);
 assert.deepEqual(input,copy);
 input.api.reverse();input.workspace.reverse();
 assert.equal(accountThird(input).accountedDigest,out.accountedDigest);
});
test('missing rows, duplicates, tenant conflicts, ambiguous mirrors and overage never produce a ready digest',()=>{
 for(const edit of [
  x=>x.calls++,x=>x.api.pop(),x=>x.api.push(x.api[1]),x=>x.api[3].hold=-1,
  x=>x.workspace[0].org='someone-else',x=>x.workspaceHeld++,x=>x.sealed=false,
  x=>x.api[1].providerRef=x.api[0].providerRef,x=>x.api[7].estimate=100000001,
  x=>x.preflights.push('a-0'),x=>x.preflights=[],x=>x.preflights=['missing'],
  x=>x.api[2].state='paid',x=>x.held=3550000001]){
   const input=sample();edit(input);assert.throws(()=>accountThird(input));
 }
 const missing=sample();missing.workspace[0].attempt='missing';delete missing.workspace[0].providerRef;
 assert.equal(accountThird(missing).reason,'UNMATCHED_WORKSPACE');
 const unlinked=sample();delete unlinked.api[7].providerRef;
 assert.equal(accountThird(unlinked).reason,'MISSING_RESPONSE_LINK');
 const ambiguous=sample();delete ambiguous.workspace[0].providerRef;
 assert.equal(accountThird(ambiguous).reason,'MIRROR_REVIEW');
});
test('late evidence, partial invoices, duplicate receipts and estimates never release the opening hold',()=>{
 const input=sample(),first=accountThird(input);
 const late={...receipt(input.api[3]),providerRef:'p-late',late:true};
 input.receipts=[late];assert.throws(()=>accountThird(input),/LATE_MAPPING_REQUIRED/);
 late.dispatchEvidence='separate-dispatch';
 input.receipts.push(receipt(input.api[1]));
 const linked=accountThird(input);
 assert.equal(linked.verifiedSubtotalNanoUSD,2468);assert.equal(linked.actualTotalNanoUSD,null);
 assert.equal(linked.unknown,2);assert.equal(linked.releasedNanoUSD,0);
 assert.equal(linked.historical.occupiedNanoUSD,3544528000);
 assert.notEqual(linked.accountedDigest,first.accountedDigest);
 input.receipts.push({...late});assert.throws(()=>accountThird(input),/DUPLICATE/);
 input.receipts=[{...late,billed:100000001}];assert.throws(()=>accountThird(input),/OVERAGE_REVIEW/);
 input.receipts=[{...late,final:false}];assert.throws(()=>accountThird(input),/UNVERIFIED/);
});
test('only an external signature bound to immutable evidence and a verified empty slot yields a proposal',()=>{
 const x=sample(),{statement:s,signed,publicKey}=example(x),approval=signed();
 const ready=providerHandoff(x,approval,publicKey,slot);
 assert.deepEqual(ready.providerBatch,{batchId:s.batchId,approvedNanoUSD:5000000000,requestLimit:100,
  accountedDigest:s.accountedDigest,approved:true,enabled:true});
 assert.equal(ready.mayDispatch,false);assert.equal(ready.releasedNanoUSD,0);
 assert.equal(ready.status,'READY_FOR_MAC_REVIEW');
 assert.equal(providerHandoff(x,approval,publicKey).reason,'REGISTRY_REQUIRED');
 assert.equal(providerHandoff(x,approval,example(x).publicKey,slot).reason,'SIGNATURE_REQUIRED');
 for(const field of Object.keys(s).filter(k=>s[k]===true)){
  assert.equal(providerHandoff(x,signed({...s,[field]:false}),publicKey,slot).status,'HOLD');
 }
 for(const change of [{requestLimit:200},{approvedNanoUSD:5000000001},{approvedNanoUSD:3550000000},{purpose:'simulation'}]){
  assert.equal(providerHandoff(x,signed({...s,...change}),publicKey,slot).status,'HOLD');
 }
 const prior={...slot,prior:ready.providerBatch};
 assert.equal(providerHandoff(x,approval,publicKey,prior).status,'REPLAY_NO_CHANGE');
 assert.equal(providerHandoff(x,signed({...s,batchId:randomUUID()}),publicKey,prior).reason,'BATCH_ALREADY_BOUND');
 x.receipts=[receipt(x.api[0])];
 assert.equal(providerHandoff(x,approval,publicKey,slot).status,'HOLD');
});
test('CLI is read-only and returns only aggregate diagnostics on invalid input',t=>{
 const dir=mkdtempSync(join(tmpdir(),'accounting-synthetic-'));t.after(()=>rmSync(dir,{recursive:true}));
 const path=join(dir,'sample.json'),book=sample();
 const cli=()=>spawnSync(process.execPath,['scripts/host/provider-accounting.mjs',path],{encoding:'utf8'});
 const payload=JSON.stringify(book);writeFileSync(path,payload);
 const output=cli();assert.equal(output.status,2);assert.equal(JSON.parse(output.stdout).reason,'MAC_SIGNOFF_REQUIRED');
 assert.ok(!output.stdout.includes('fictional'));assert.equal(readFileSync(path,'utf8'),payload);
 writeFileSync(path,'bad-local-private-line');
 const bad=cli();assert.equal(bad.status,2);assert.ok(!bad.stdout.includes('bad-local-private-line'));
 assert.deepEqual(readdirSync(dir),['sample.json']);
});

test('CLI verifies the same preapproved payload and does not touch the single-slot inventory',t=>{
 const dir=mkdtempSync(join(tmpdir(),'trial-approval-local-'));t.after(()=>rmSync(dir,{recursive:true}));
 const input=sample(),keys=example(input);
 const files=[input,keys.signed(),keys.publicKey.export({type:'spki',format:'pem'}),slot].map((v,i)=>{
  const path=join(dir,'item-'+i),str=typeof v==='string'?v:JSON.stringify(v);
  writeFileSync(path,str);return {path,str};
 });
 const result=spawnSync(process.execPath,['scripts/host/provider-accounting.mjs',...files.map(f=>f.path)],{encoding:'utf8'});
 assert.equal(result.status,0);
 const out=JSON.parse(result.stdout);
 assert.equal(out.status,'READY_FOR_MAC_REVIEW');
 assert.equal(out.providerBatch.accountedDigest,keys.statement.accountedDigest);
 assert.equal(out.mayDispatch,false);assert.equal(out.actualTotalNanoUSD,null);
 for(const f of files)assert.equal(readFileSync(f.path,'utf8'),f.str);
 assert.equal(readdirSync(dir).length,4);
});
