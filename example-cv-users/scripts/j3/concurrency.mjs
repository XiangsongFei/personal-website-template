import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resumeTextPath,textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';

const section='profile';
const path=resumeTextPath+'/'+section;
const save=resumeTextPath+'/save';
const original=resumeTextPath+'/operation';

export async function verifyJ3Concurrency({actor,transport,observe,freeze,record=()=>{}}){
  const initial=await transport('textRead',actor,path);
  assert.equal(initial.status,200,'J3_CAS_INITIAL_READ');
  assert.equal(initial.value.siteId,actor.site);
  assert.equal(initial.value.revision,1,'J3_CAS_INITIAL_BASIS');
  const variants=['Joint concurrent Alice one','Joint concurrent Alice two'];
  const attempts=await Promise.all(variants.map(async name=>{
    const content=structuredClone(initial.value.content);
    content.translations.en.name=name;
    const command=textCommand({siteId:actor.site,section,expectedRevision:1,content,requestId:randomUUID()});
    const key={siteId:actor.site,section,expectedRevision:1,requestId:command.requestId,digest:await textCommandDigest(command)};
    return {command,key,identity:{...key,uid:actor.uid,sid:actor.sid}};
  }));
  const resultFor=(reply,attempt)=>{
    const {requestId,digest}=attempt.key;
    if(reply?.status===409&&reply.value?.code==='REQUEST_CONFLICT')return 'rejected';
    if(reply?.status!==200||reply.value?.state!=='saved'||reply.value.requestId!==requestId||reply.value.digest!==digest)return 'UNKNOWN';
    try{
      assert.deepEqual(reply.value.snapshot,{siteId:actor.site,section,revision:2,content:attempt.command.content});
      return 'confirmed';
    }catch{ return 'UNKNOWN'; }
  };
  async function stopUnknown(pending){
    freeze();
    for(const entry of pending){
      record({...entry.identity,outcome:'UNKNOWN'});
      try {
        const native=await observe([entry.identity]);
        const reply=await transport('originalTextRead',actor,original,entry.key);
        if(native.committed.includes(entry.key.requestId)&&resultFor(reply,entry)==='confirmed')
          record({...entry.identity,outcome:'reconciled'});
      }catch{ record({...entry.identity,outcome:'reconciliation-unavailable'}); }
    }
    throw Object.assign(Error('J3_CAS_UNCONFIRMED_WRITE'),{status:'UNKNOWN'});
  }
  for(const attempt of attempts)record({...attempt.identity,outcome:'pending'});
  const replies=await Promise.allSettled(attempts.map(attempt=>transport('textSave',actor,save,attempt.command)));
  const outcomes=replies.map((reply,index)=>resultFor(reply.value,attempts[index]));
  if(outcomes.includes('UNKNOWN'))return stopUnknown(attempts.filter((_,index)=>outcomes[index]==='UNKNOWN'));
  outcomes.forEach((outcome,index)=>record({...attempts[index].identity,outcome}));
  assert.deepEqual(outcomes.toSorted(),['confirmed','rejected'],'J3_CAS_SINGLE_WINNER');
  const winner=attempts[outcomes.indexOf('confirmed')];
  const evidence=attempts.map(row=>row.identity);
  const beforeReplay=await observe(evidence);
  assert.deepEqual(beforeReplay,{committed:[winner.key.requestId],outbox:0,published:0});
  record({...winner.identity,outcome:'same-key-replay-pending'});
  let replay;
  try { replay=await transport('textSave',actor,save,winner.command); }
  catch { return stopUnknown([winner]); }
  if(resultFor(replay,winner)!=='confirmed')return stopUnknown([winner]);
  record({...winner.identity,outcome:'same-key-replay-confirmed'});
  assert.deepEqual(await observe(evidence),beforeReplay);
  const last=await transport('textRead',actor,path);
  assert.deepEqual(last,{status:200,value:replay.value.snapshot});
  return true;
}
