import assert from 'node:assert/strict';
import {closeSync,fsyncSync,lstatSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {j7FixedInputs,j7LocalBudget} from '../j7/native-contract.mjs';
import {checkedFile} from '../j1-a/inputs.mjs';
import {j6aSceneId} from './native-target.mjs';
import {assertJ2ClosedBusinessState} from '../j2/business-recovery-point.mjs';

const digest=/^[a-f0-9]{64}$/;
const runPattern=/^(?:j6-[bc]|j7|j2-c2)-[a-f0-9]{16}$/;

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

export function readJ6BEvidence(path,run,expectedSHA){
  assert.match(run,runPattern);
  const lines=checkedFile(path,expectedSHA).toString('utf8').trim().split('\n').map(JSON.parse);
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
  const qualification=lines.find(row=>row.kind==='qualification'&&row.data.observed?.rows)?.data.observed;
  const owners=qualification?.rows;
  assert.deepEqual([qualification?.sites,qualification?.receipts,qualification?.liveSessions],[2,2,3]);
  assert.deepEqual(owners?.map(row=>[row.slot,row.uid,row.siteRequest,row.proofId]),
    ['alice','bob'].map(slot=>[slot,fixed.source.accounts[slot].uid,fixed.source.siteKeys[slot],fixed.source.sourceProofIds[slot]]),
    'J7_EVIDENCE_FROZEN_OWNER_ORIGINALS');
  for(const field of ['siteId','sid','grantId']){
    assert.ok(owners.every(owner=>uuid(owner[field]))&&new Set(owners.map(owner=>owner[field])).size===2,
      'J7_EVIDENCE_DISTINCT_OWNER_BINDINGS');
  }
  assert.ok(owners.every(owner=>owner.owner&&owner.originalReceipt&&owner.proofBound&&
    [owner.siteCommit,owner.registerCommit,owner.grantCommit].every(state=>state==='committed')),'J7_EVIDENCE_OWNER_PERSISTENCE');
  const lookup=new Map(),browserSaves=new Map();
  for(const owner of owners){
    const {slot}=owner;
    const keys=[...fixed.manual.filter(row=>row.slot===slot).map(row=>row.requestId),fixed.browser[slot].project,fixed.browser[slot].profile];
    for(const key of keys)lookup.set(key,owner);
    browserSaves.set(fixed.browser[slot].save,owner);
  }
  for(const {original,rpc,text} of workspace){
    if(original){
      const matching=fixed.manual.find(row=>row.requestId===original.requestId);
      assert.ok(matching&&matching.slot===original.slot,'J7_EVIDENCE_MANUAL_JOURNAL_SCOPE');
    }
    if(rpc){
      const owner=lookup.get(rpc.requestId);
      assert.ok(owner&&['reserve','finish'].includes(rpc.action)&&rpc.siteId===owner.siteId&&
        rpc.uid===owner.uid&&rpc.sid===owner.sid,'J7_EVIDENCE_RPC_JOURNAL_SCOPE');
    }
    if(text){
      const owner=browserSaves.get(text.requestId);
      assert.ok(owner&&text.siteId===owner.siteId&&text.slot===owner.slot&&text.expectedRevision===1,
        'J7_EVIDENCE_TEXT_JOURNAL_SCOPE');
    }
  }
  const manualKeys=new Set(fixed.manual.map(row=>row.requestId));
  for(const [key] of lookup){
    const calls=workspace.filter(row=>row.rpc?.requestId===key).map(row=>row.rpc);
    const expectedCalls=[['reserve','dispatching',undefined,undefined],['reserve','observed',200,'reserved'],
      ['finish','dispatching',undefined,undefined],['finish','observed',200,'settled']];
    if(manualKeys.has(key)){
      expectedCalls.push(['reserve','dispatching',undefined,undefined],['reserve','observed',200,'complete']);
      const original=workspace.filter(row=>row.original?.requestId===key).map(row=>row.original);
      assert.deepEqual(original.map(row=>row.state),['dispatching','persisted'],'J7_EVIDENCE_MANUAL_INTENT_SEQUENCE');
      assert.ok(digest.test(original[0].fingerprint)&&original[1].units===576,'J7_EVIDENCE_MANUAL_PAYLOAD');
    }
    assert.deepEqual(calls.map(row=>[row.action,row.state,row.http,row.result]),expectedCalls,'J7_EVIDENCE_AI_RPC_SEQUENCE');
  }
  const expected=[...lookup].map(([requestId,owner])=>({requestId,siteId:owner.siteId,state:'complete',units:576}))
    .sort((a,b)=>a.requestId.localeCompare(b.requestId));
  assert.deepEqual(browser.settled,expected,'J7_EVIDENCE_LEDGER_ORIGINALS');
  const saves=[];
  for(const [key] of browserSaves){
    const records=workspace.filter(row=>row.text?.requestId===key).map(row=>row.text);
    assert.deepEqual(records.map(row=>[row.state,row.http]),
      [['dispatching',undefined],['acknowledged',200],['persisted',undefined]],'J7_EVIDENCE_NATIVE_SAVE_SEQUENCE');
    saves.push(records.at(-1));
  }
  assert.ok(lines.some(row=>row.kind==='qualification'&&row.data.closed?.sessions===0&&row.data.closed?.refreshTokens===0),
    'J7_EVIDENCE_SESSIONS');
  const meter=lines.find(row=>row.kind==='usage')?.data;
  assert.ok(meter?.usage?.normal?.http>0&&!meter.fault,'J7_EVIDENCE_BUDGET');
  for(const phase of ['normal','reserve']){
    for(const [key,value] of Object.entries(meter.usage[phase])){
      assert.ok(Number.isSafeInteger(value)&&value>=0&&value<=j7LocalBudget[phase][key],'J7_EVIDENCE_COUNTER');
    }
    const elapsed=meter.usage.elapsedMs[phase];
    assert.ok(Number.isSafeInteger(elapsed)&&elapsed>=0&&elapsed<=j7LocalBudget.durationSeconds[phase]*1000,
      'J7_EVIDENCE_DURATION');
  }
  return {manualOriginals:manual.reconciled,settled:browser.settled,saves,
    browsers:browser.browserResponses,externalProviderCalls:0,usage:meter.usage};
}


export function j2PendingWrites(lines){
  const pending=j6BPendingWrites(lines);
  const last=kind=>lines.findLast(row=>row.kind===kind)?.data;
  for(const kind of ['recovery-ai-hold','recovery-outbox-hold']){
    if(last(kind)?.state==='dispatching')pending.push(kind);
  }
  for(const field of ['renameInFlight','installInFlight','restoreInFlight']){
    if(lines.findLast(row=>row.kind==='restore-foundation'&&Object.hasOwn(row.data,field))?.data[field])pending.push(field);
  }
  return pending;
}

export function checkJ2BusinessEvidence(lines,build,mode,budgets){
  assert.equal(lines[0]?.kind,'build');
  assert.deepEqual(lines[0].data,{build,mode},'J2_C2_EVIDENCE_BUILD');
  assert.deepEqual(j2PendingWrites(lines),[],'J2_C2_PENDING_WRITES');
  const sourceRun='j6-c-'+lines[0].run.slice(-16);
  const stages=lines.filter(row=>row.kind==='recovery-point').map(row=>row.data);
  assert.deepEqual(stages.map(row=>row.stage),['source-lease-clock-settled','source-verified','restore-closed-verified']);
  const [leases,source,restore]=stages;
  assert.equal(leases.scheduledAfter,0);
  assert.ok(leases.waitMs>=0&&leases.waitMs<=60_000);
  assert.ok(source.backupBytes>5&&source.tool?.version==='pg_dump (PostgreSQL) 17.12');
  const {id,sourceCluster,restoreCluster,snapshotSHA256,dumpSHA256}=source.binding;
  assert.equal(id,j6aSceneId(sourceRun,'recovery/point'));
  assert.notEqual(sourceCluster,restoreCluster);
  assert.ok([sourceCluster,restoreCluster,snapshotSHA256,dumpSHA256].every(value=>digest.test(value)));
  assert.deepEqual([restore.pointId,restore.cluster,restore.snapshotSHA256,restore.dumpSHA256],
    [id,restoreCluster,snapshotSHA256,dumpSHA256]);
  assert.deepEqual(restore.observed,source.observed,'J2_C2_DOMAIN_DRIFT');
  assertJ2ClosedBusinessState(source.observed.gates,source.observed.authority);
  assert.deepEqual([restore.domains,restore.files,restore.unknownOutbox,restore.unknownAi],[9,1,1,1]);
  const [asset]=restore.observed.assets;
  assert.deepEqual(restore.nativeBackend,{version:asset.nativeVersion,tenant:'j2-a-'+lines[0].run.slice(-16),
    length:asset.size,sha256:asset.sha256,wrongVersionDenied:true},'J2_C2_NATIVE_BACKEND_PROOF');
  const outbox=lines.findLast(row=>row.kind==='recovery-outbox-hold')?.data;
  const ai=lines.findLast(row=>row.kind==='recovery-ai-hold')?.data;
  assert.ok(outbox?.state==='unknown'&&outbox.attempts===1&&outbox.localAcknowledgementWithheld&&!outbox.redispatched);
  assert.ok(ai?.state==='unknown'&&ai.provenReserved&&ai.mockResponses===1&&ai.externalRequests===0);
  assert.ok(restore.observed.unknown.some(row=>row.domain==='outbox'&&row.id===outbox.id&&row.attempts===1));
  assert.ok(restore.observed.unknown.some(row=>row.domain==='aiLedger'&&row.id===j6aSceneId(sourceRun,'recovery/ai-hold')&&row.reservedUnits===31500));
  const [restored,retired,usage]=lines.slice(-3);
  assert.deepEqual([restored.kind,retired.kind,usage.kind],['restore-retirement','retirement','recovery-usage']);
  assert.ok(restored.data.verified&&restored.data.removed&&restored.data.cleanup.verified&&
    retired.data.verified&&retired.data.removed&&retired.data.foundation.verified);
  assert.deepEqual([usage.data.restore.normal.backups,usage.data.restore.normal.restores,usage.data.restore.normal.backendReads],
    [1,1,2]);
  for(const target of ['source','restore']){
    const counters=usage.data[target],limit=budgets[target];
    for(const phase of ['normal','reserve']){
      for(const [key,value] of Object.entries(counters[phase])){
        assert.ok(Number.isSafeInteger(value)&&value>=0&&value<=limit[phase][key],'J2_C2_EVIDENCE_COUNTER');
      }
      const elapsed=counters.elapsedMs[phase];
      assert.ok(Number.isSafeInteger(elapsed)&&elapsed>=0&&elapsed<=limit.durationSeconds[phase]*1000,
        'J2_C2_EVIDENCE_DURATION');
    }
  }
  return {usage:usage.data,result:{sourceCluster,restoreCluster,dumpSHA256,snapshotSHA256,domains:restore.domains,
    files:restore.files,unknownOutbox:restore.unknownOutbox,unknownAi:restore.unknownAi,nativeBackend:restore.nativeBackend}};
}
