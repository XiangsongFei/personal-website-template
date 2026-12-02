import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {uuid} from '../../lib/business/protocol.mjs';
import {introductionPath,introductionText,parseIntroduction,parseSaveReceipt,prepareIntroduction} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,repeatableTextSections,textCommand,textCommandDigest,textSections} from '../../lib/editor/resume-text.ts';
import {savedPreviewPath} from '../../lib/editor/saved-preview.ts';
import {editRecords,sampleText} from '../s47/full-text.mjs';

const knownRejections=new Map([[400,'INVALID_INPUT'],[401,'IDENTITY_REQUIRED'],[403,'BUSINESS_DENIED'],[409,'REQUEST_CONFLICT']]);
const labels=[
  {zh:'联合验收甲的独立介绍',en:'Joint acceptance introduction for Alice'},
  {zh:'联合验收乙的独立介绍',en:'Joint acceptance introduction for Bob'},
];
const ordinary=(section)=>resumeTextPath+'/'+section;
const same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
const expectedSnapshot=(command)=>({
  siteId:command.siteId,section:command.section,revision:command.expectedRevision+1,content:command.content,
});

export function assertJ3Owners(owners){
  assert.ok(Array.isArray(owners)&&owners.length===2,'J3_PERSISTENCE_TWO_OWNERS');
  for(const key of ['uid','sid','site']){
    assert.ok(owners.every(owner=>uuid(owner[key]))&&new Set(owners.map(owner=>owner[key])).size===2,
      'J3_PERSISTENCE_DISTINCT_'+key.toUpperCase());
  }
}

// transport owns per-hop authorization and accounting. confirmReceipt must use
// an independent read connection. Neither callback is supplied by user input.
export async function runJ3Persistence({owners,transport,confirmReceipt,freeze,record=()=>{}}){
  assertJ3Owners(owners);
  const confirmed=[];
  const saved=[];
  async function write(actor,{route,path,body,lookup,identity,validate,validateLookup=validate}){
    const {uid,sid}=actor;
    const bound={...identity,uid,sid};
    record({...bound,outcome:'pending'});
    let reply;
    try {
      reply=await transport(route,actor,path,body);
      if(reply.status===200){
        const result=await validate(reply.value);
        if(result){
          confirmed.push(bound);
          record({...bound,outcome:'confirmed'});
          return result;
        }
      }
    }catch{
      reply=undefined;
    }
    if(knownRejections.get(reply?.status)===reply?.value?.code&&reply?.value?.code){
      record({...bound,outcome:'rejected',status:reply.status,code:reply.value.code});
      throw Error('J3_PERSISTENCE_WRITE_REJECTED');
    }
    // Freeze before any diagnostic reads. A reconciled unexpected result
    // still stops this run. Only the original Owner, Session and key are read.
    freeze();
    record({...bound,outcome:'UNKNOWN'});
    let recovered;
    try {
      const exact=await transport('originalTextRead',actor,lookup.path,lookup.body);
      if(exact.status===200)recovered=await validateLookup(exact.value);
    }catch{
      record({...bound,outcome:'application-receipt-unavailable'});
    }
    let independent=false;
    try { independent=await confirmReceipt(bound)===true; }
    catch { record({...bound,outcome:'independent-receipt-unavailable'}); }
    if(recovered&&independent){
      record({...bound,outcome:'reconciled'});
      throw Object.assign(Error('J3_PERSISTENCE_RECONCILED_STOP'),{status:'STOP'});
    }
    throw Object.assign(Error('J3_PERSISTENCE_UNKNOWN'),{status:'UNKNOWN'});
  }
  for(const [index,actor] of owners.entries()){
    const intro=await transport('textRead',actor,introductionPath);
    assert.equal(intro.status,200,'J3_PERSISTENCE_INTRODUCTION_READ');
    assert.equal(intro.value.siteId,actor.site,'J3_PERSISTENCE_OWNER_SITE');
    assert.equal(intro.value.revision,0,'J3_PERSISTENCE_INITIAL_INTRODUCTION');
    const attempt=prepareIntroduction(intro.value,labels[index],randomUUID());
    const introKey={section:'introduction',siteId:actor.site,requestId:attempt.body.command.request_id,
      expectedRevision:intro.value.revision,digest:await attempt.digest};
    const expectedIntro=await write(actor,{
      route:'introductionSave',path:introductionPath,body:attempt.body,identity:introKey,
      lookup:{path:resumeTextPath+'/introduction-receipt',body:introKey},
      validate:async value=>{
        const draft=await parseSaveReceipt(value,attempt);
        if(draft&&draft.siteId===actor.site&&draft.revision===1&&same(introductionText(draft),labels[index]))return draft;
      },
      validateLookup:value=>{
        const draft=parseIntroduction(value?.draft);
        if(value?.state==='saved'&&value.requestId===introKey.requestId&&value.digest===introKey.digest
          &&draft?.siteId===actor.site&&draft.revision===1&&draft.record?.id===attempt.body.command.payload.entries[0].id
          &&same(introductionText(draft),labels[index]))return draft;
      },
    });
    const snapshots=new Map();
    for(const section of textSections){
      const initial=await transport('textRead',actor,ordinary(section));
      assert.equal(initial.status,200,'J3_PERSISTENCE_SECTION_READ');
      assert.equal(initial.value.revision,0,'J3_PERSISTENCE_INITIAL_REVISION');
      assert.equal(initial.value.siteId,actor.site,'J3_PERSISTENCE_OWNER_SITE');
      async function save(expectedRevision,content){
        const command=textCommand({siteId:actor.site,section,expectedRevision,content,requestId:randomUUID()});
        const identity={siteId:command.siteId,section,expectedRevision,requestId:command.requestId,
          digest:await textCommandDigest(command)};
        const expected=expectedSnapshot(command);
        return write(actor,{
          route:'textSave',path:ordinary('save'),body:command,identity,
          lookup:{path:ordinary('operation'),body:identity},
          validate:value=>{
            if(value?.state!=='saved'||value.requestId!==identity.requestId||value.digest!==identity.digest)return;
            assert.deepEqual(value.snapshot,expected,'J3_PERSISTENCE_WRITTEN_SNAPSHOT');
            return value.snapshot;
          },
        });
      }
      const content=sampleText(section);
      if(section==='profile'&&index===1){
        content.translations.zh.name='乙 个人资料';
        content.translations.en.name='Synthetic Bob';
      }
      let current=await save(0,content);
      if(index===0&&repeatableTextSections.includes(section))
        current=await save(current.revision,editRecords(section,current.content));
      assert.deepEqual(await transport('textRead',actor,ordinary(section)),{status:200,value:current});
      snapshots.set(section,current);
    }
    const preview=await transport('savedPreview',actor,savedPreviewPath);
    assert.equal(preview.status,200);
    assert.equal(preview.value.snapshot.siteId,actor.site);
    assert.deepEqual(preview.value.snapshot.introduction,expectedIntro);
    assert.deepEqual(preview.value.snapshot.sections,[...snapshots.values()]);
    saved.push({siteId:actor.site,introduction:expectedIntro.revision,sections:Object.fromEntries(
      [...snapshots].map(([section,snapshot])=>[section,snapshot.revision]))});
  }
  return {saved,confirmed};
}
