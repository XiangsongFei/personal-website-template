import assert from 'node:assert/strict';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {j7FixedInputs} from '../j7/native-contract.mjs';
import {checkedFile} from '../j1-a/inputs.mjs';

const digest=/^[a-f0-9]{64}$/;
const runPattern=/^(?:j6-[bc]|j7)-[a-f0-9]{16}$/;

export function openJ6BJournal(directory,run){
  assert.match(run,runPattern);
  const info=lstatSync(directory);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700&&realpathSync(directory)===directory,
    'J6_B_JOURNAL_PRIVATE');
  const path=join(directory,run+'-scene.jsonl');
  const descriptor=openSync(path,'ax',0o600);
  try{
    const parent=openSync(directory,'r');
    try{fsyncSync(parent);}finally{closeSync(parent);}
  }catch(error){closeSync(descriptor);throw error;}
  let sequence=0;
  return {path,
    record(kind,data){
      const line=JSON.stringify({run,sequence:sequence+1,kind,data});
      assert.ok(!/"(?:authorization|cookie|password|access_token|refresh_token|ownerTokens|workerToken|token)":/i.test(line)&&
        !/[\w-]{24,}\.[\w-]{25,}\.[\w-]{30,}/.test(line),'J6_B_JOURNAL_SENSITIVE');
      writeFileSync(descriptor,line+'\n');
      fsyncSync(descriptor);
      sequence++;
    },
    close(){closeSync(descriptor);},
  };
}

export function readJ6BEvidence(path,run){
  assert.match(run,runPattern);
  const lines=checkedFile(path).toString('utf8').trim().split('\n').map(JSON.parse);
  assert.ok(lines.length&&lines.every((row,index)=>row.run===run&&row.sequence===index+1),'J6_B_JOURNAL_SEQUENCE');
  return lines;
}

export function j6BPendingWrites(lines){
  const observations=new Map();
  for(const {kind,data} of lines){
    if(['draft','release-write','version','outbox'].includes(kind)){
      const key=data.requestId??data.eventId;
      if(uuid(key)&&(observations.get(key)!=='UNKNOWN'||data.state==='persisted'))observations.set(key,data.state);
    }else if(kind==='share-original'){
      const {key,state}=data;
      if(uuid(key))observations.set(key,state);
    }else if(kind==='file'){
      for(const row of data.writeIntents??[])observations.set(row.intent.requestId,row.state);
      const verified=data.writeReconciliation;
      if(verified?.state==='COMMITTED_ORIGINAL_KEY')observations.set(verified.request,'persisted');
      if(verified?.state==='UNKNOWN')observations.set(verified.request,'UNKNOWN');
    }
  }
  return [...observations].filter(([,state])=>['UNKNOWN','unknown','in-flight','dispatching','acknowledged'].includes(state))
    .map(([key])=>key);
}

export function checkJ6BEvidence(lines,build,mode){
  assert.deepEqual(lines[0]?.data,{build,mode},'J6_B_EVIDENCE_BUILD');
  assert.deepEqual(j6BPendingWrites(lines),[],'J6_B_EVIDENCE_ORIGINALS');
  const final=lines.at(-1);
  assert.equal(final.kind,'retirement');
  assert.ok(final.data.verified&&final.data.removed&&final.data.foundation.verified,'J6_B_EVIDENCE_RETIREMENT');
  const result=lines.find(row=>row.kind==='result')?.data;
  assert.ok(result?.publicBytes&&result.crossSiteDenied&&result.withdrawalDenied&&digest.test(result.sha256)&&
    uuid(result.nativeVersion)&&result.length>0,'J6_B_EVIDENCE_PUBLIC_BYTES');
  const media=lines.filter(row=>row.kind==='media').map(row=>row.data);
  assert.deepEqual(media.map(row=>[row.kind,row.status]),[['lease',200],['storage',200]]);
  assert.ok(media[0].traceId===media[1].traceId&&media[0].version===result.nativeVersion,'J6_B_EVIDENCE_READ_TRACE');
  const outbox=lines.filter(row=>row.kind==='outbox').map(row=>row.data);
  assert.deepEqual(outbox.map(row=>row.state),['superseded','dispatching','delivered']);
  const delivery=outbox.at(-1);
  assert.ok(delivery.mutualTLS&&delivery.publicationRevision===2&&digest.test(delivery.bodySHA256),'J6_B_EVIDENCE_OUTBOX');
  assert.ok(lines.some(row=>row.kind==='qualification'&&row.data.closed?.sessions===0&&row.data.closed?.refreshTokens===0),
    'J6_B_EVIDENCE_SESSIONS');
  const meter=lines.find(row=>row.kind==='usage')?.data;
  assert.ok(meter?.usage?.normal?.http>0&&!meter.fault,'J6_B_EVIDENCE_BUDGET');
  return {result,delivery,usage:meter.usage};
}

export function checkJ6CEvidence(lines,build,mode){
  assert.deepEqual(lines[0]?.data,{build,mode},'J6_C_EVIDENCE_BUILD');
  assert.deepEqual(j6BPendingWrites(lines),[],'J6_C_EVIDENCE_ORIGINALS');
  const final=lines.at(-1);
  assert.equal(final.kind,'retirement');
  assert.ok(final.data.verified&&final.data.removed&&final.data.foundation.verified,'J6_C_EVIDENCE_RETIREMENT');
  const proof=lines.find(row=>row.kind==='joint-proof')?.data;
  assert.ok(proof?.revocationDenied&&proof.rangeDenied&&proof.publicationRevision===2&&
    digest.test(proof.sha256)&&uuid(proof.nativeVersion)&&proof.size>0,'J6_C_EVIDENCE_BYTES');
  const originals=lines.filter(row=>row.kind==='share-original').map(row=>row.data);
  assert.deepEqual(originals.map(row=>[row.action,row.state]),
    ['create','create','revoke'].flatMap(action=>[[action,'dispatching'],[undefined,'dispatching'],
      [undefined,'acknowledged'],[action,'persisted']]));
  const expiry=lines.find(row=>row.kind==='natural-expiry')?.data;
  assert.ok(expiry?.expired&&expiry.unrevoked&&uuid(expiry.shareId)&&expiry.shareId!==proof.shareId&&
    uuid(expiry.requestId),'J6_C_EVIDENCE_NATURAL_EXPIRY');
  assert.deepEqual([expiry.initialHTTP,expiry.finalHTTP,expiry.bytes],[200,410,0]);
  const keys=[originals[0].key,expiry.requestId,proof.revokeKey];
  assert.ok(keys.every(uuid)&&new Set(keys).size===3);
  assert.deepEqual(originals.map(row=>row.key),keys.flatMap(key=>Array(4).fill(key)));
  assert.deepEqual([originals[2].status,originals[6].status,originals[10].status],[200,200,200]);
  const browsers=lines.filter(row=>row.kind==='browser').map(row=>row.data);
  assert.deepEqual(browsers.map(({kind,download,sha256,bytes})=>[kind,download,sha256,bytes]),
    [['chrome','browser-file',proof.sha256,proof.size],['safari','system-file',proof.sha256,proof.size]]);
  const disk=lines.find(row=>row.kind==='browser-detail'&&row.data.key==='safariDiskSave')?.data.value;
  assert.deepEqual(disk,{name:browsers[1].name,bytes:proof.size,sha256:proof.sha256},'J6_C_EVIDENCE_SAFARI_DISK');
  const safariBoundary=lines.find(row=>row.kind==='browser-detail'&&row.data.key==='safariDownloadBoundary')?.data.value;
  assert.ok(safariBoundary?.osSaveObserved&&safariBoundary.retryDenied&&safariBoundary.copyRetainedAfterRevoke&&
    safariBoundary.testCopyRemoved,'J6_C_EVIDENCE_SAFARI_REVOKE');
  const direct=lines.find(row=>row.kind==='direct-share-audit')?.data;
  assert.deepEqual(direct,{tokensChecked:2,complete:13,matches:0},'J6_C_EVIDENCE_DIRECT_SHARE_AUDIT');
  const audit=lines.find(row=>row.kind==='browser-audit')?.data;
  assert.ok(audit?.browsers.chrome>0&&audit.browsers.safari>0&&audit.requests===audit.scanned&&
    !audit.missing&&!audit.duplicate&&!audit.interrupted&&!audit.unreadable&&!audit.uncorrelated&&
    !audit.pendingResponses&&!audit.matches.length&&audit.safariPdfDenials?.completeEmptyNoStore===1,'J6_C_EVIDENCE_BROWSER_AUDIT');
  assert.ok(lines.some(row=>row.kind==='qualification'&&row.data.closed?.sessions===0&&row.data.closed?.refreshTokens===0),
    'J6_C_EVIDENCE_SESSIONS');
  const meter=lines.find(row=>row.kind==='usage')?.data;
  assert.ok(meter?.usage?.normal?.http>0&&!meter.fault,'J6_C_EVIDENCE_BUDGET');
  return {result:proof,expiry,browsers,responseCoverage:audit.browsers,usage:meter.usage};
}


export function j7PendingWrites(lines){
  const pending=new Map();
  for(const row of lines.filter(row=>row.kind==='workspace')){
    const {original,text,rpc}=row.data;
    if(original||text){
      const {requestId,state}=original??text;
      if(uuid(requestId))pending.set(requestId,state);
    }else if(rpc&&uuid(rpc.requestId)&&rpc.action!=='receipt'){
      const prior=pending.get(rpc.requestId);
      if(!['settled','persisted'].includes(prior)){
        if(rpc.state==='dispatching'||rpc.result==='reserved')pending.set(rpc.requestId,'dispatching');
        else if(rpc.result==='settled'||rpc.result==='complete')pending.set(rpc.requestId,'settled');
        else if(rpc.action==='finish'||rpc.http>=500||rpc.result==='unknown')pending.set(rpc.requestId,'UNKNOWN');
        else if(rpc.http>=400)pending.set(rpc.requestId,'rejected');
      }
    }
  }
  return [...pending].filter(([,state])=>['UNKNOWN','dispatching','acknowledged'].includes(state)).map(([key])=>key);
}

export function checkJ7Evidence(lines,build,mode){
  assert.deepEqual(lines[0]?.data,{build,mode},'J7_EVIDENCE_BUILD');
  assert.deepEqual(j7PendingWrites(lines),[],'J7_EVIDENCE_ORIGINALS');
  const final=lines.at(-1);
  assert.equal(final.kind,'retirement');
  assert.ok(final.data.verified&&final.data.removed&&final.data.foundation.verified,'J7_EVIDENCE_RETIREMENT');
  const workspace=lines.filter(row=>row.kind==='workspace').map(row=>row.data);
  const fixed=j7FixedInputs(lines[0].run);
  const manual=workspace.find(row=>row.verified===true);
  assert.deepEqual(manual?.reconciled,fixed.manual.map(row=>row.requestId),'J7_EVIDENCE_MANUAL_ORIGINALS');
  assert.equal(manual.provider.externalCalls,0);
  const browser=workspace.find(row=>row.browserProvider);
  assert.ok(browser?.settled.length===8&&browser.browserProvider.externalCalls===0&&browser.browserProvider.responses.length===4,
    'J7_EVIDENCE_BROWSER_MOCK');
  assert.ok(browser.browserResponses.chrome>0&&browser.browserResponses.safari>0);
  const owners=lines.find(row=>row.kind==='qualification'&&row.data.observed?.rows)?.data.observed.rows;
  assert.deepEqual(owners?.map(row=>[row.slot,row.uid]),['alice','bob'].map(slot=>[slot,fixed.source.accounts[slot].uid]));
  const expected=owners.flatMap(({siteId,slot})=>[
    ...fixed.manual.filter(row=>row.slot===slot).map(row=>row.requestId),fixed.browser[slot].project,fixed.browser[slot].profile]
    .map(requestId=>({requestId,siteId,state:'complete',units:576}))).sort((a,b)=>a.requestId.localeCompare(b.requestId));
  assert.deepEqual(browser.settled,expected,'J7_EVIDENCE_LEDGER_ORIGINALS');
  const saves=workspace.filter(row=>row.text?.state==='persisted').map(row=>row.text);
  assert.deepEqual(saves.map(({slot,requestId,siteId})=>[slot,requestId,siteId]),
    owners.map(({slot,siteId})=>[slot,fixed.browser[slot].save,siteId]),'J7_EVIDENCE_SAVES');
  assert.ok(lines.some(row=>row.kind==='qualification'&&row.data.closed?.sessions===0&&row.data.closed?.refreshTokens===0),
    'J7_EVIDENCE_SESSIONS');
  const meter=lines.find(row=>row.kind==='usage')?.data;
  assert.ok(meter?.usage?.normal?.http>0&&!meter.fault,'J7_EVIDENCE_BUDGET');
  return {manualOriginals:manual.reconciled,settled:browser.settled,saves,
    browsers:browser.browserResponses,externalProviderCalls:0,usage:meter.usage};
}
