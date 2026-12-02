import {deny,exact,sha256,uuid} from '../../lib/business/protocol.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';
import {planJ5PrivateRestore} from './site-version-contract.mjs';

const axes=['introduction','appearance','methodPairs','files'];
const validRevision=value=>Number.isSafeInteger(value)&&value>=0;

async function prepareRestore(scope,input){
  const {uid,sid,siteId}=exact(scope,['uid','sid','siteId']);
  const {requestId,sourceVersionId,expected}=exact(input,['requestId','sourceVersionId','expected']);
  exact(expected,['siteId','sections',...axes]);
  const sections=exact(expected.sections,textSections);
  if(![uid,sid,siteId,requestId,sourceVersionId].every(uuid)||expected.siteId!==siteId||
    !axes.every(key=>validRevision(expected[key]))||!textSections.every(key=>validRevision(sections[key]))){
    deny('INVALID_INPUT',400);
  }
  const subject={uid,sid,siteId};
  const basis={
    siteId,
    ...Object.fromEntries(axes.map(key=>[key,expected[key]])),
    sections:Object.fromEntries(textSections.map(key=>[key,sections[key]])),
  };
  const command={requestId,sourceVersionId,expected:basis};
  const digest=await sha256(new TextEncoder().encode(JSON.stringify({operation:'j5-private-restore-v1',subject,command})));
  return {subject,command,digest};
}

function nextRevision(current){
  if(!validRevision(current+1))deny('REVISION_EXHAUSTED',409);
  return current+1;
}

// All adapter methods share a transaction and site lock. Authority and exact
// asset versions must remain protected through commit. persist stages the private
// draft, immutable revision history, audit and receipt together. Any error rolls
// them all back, including an authority failure after staging.
async function executeRestore(repo,scope,input,readOnly){
  const {subject,command,digest}=await prepareRestore(scope,input);
  const {siteId}=subject;
  const {requestId,sourceVersionId,expected}=command;
  return repo.transaction(siteId,async tx=>{
    if(!await tx.authorize(subject))deny();
    const receipt=await tx.receipt(subject,requestId);
    if(receipt){
      if(receipt.siteId!==siteId||receipt.requestId!==requestId||
        receipt.sourceVersionId!==sourceVersionId||receipt.digest!==digest){
        deny('IDEMPOTENCY_CONFLICT',409);
      }
      if(!await tx.authorize(subject))deny();
      return structuredClone(receipt);
    }
    if(readOnly)return null;

    const target=await tx.siteVersion(sourceVersionId);
    if(target?.id!==sourceVersionId||target.siteId!==siteId)deny('VERSION_UNAVAILABLE',404);
    const current=await tx.currentDraft();
    if(current?.siteId!==siteId)deny('DRAFT_UNAVAILABLE',503);
    const plan=await planJ5PrivateRestore({siteId,requestId,target,current,expected,
      isVersionReadable:ref=>tx.isVersionReadable(ref)});
    const basis={
      siteId,
      ...Object.fromEntries(axes.map(key=>[key,nextRevision(expected[key])])),
      sections:Object.fromEntries(textSections.map(key=>[key,nextRevision(expected.sections[key])])),
    };
    const {text,appearance,methodPairs,files}=plan.content;
    const draft={
      siteId,
      text:{siteId,introduction:{...text.introduction,revision:basis.introduction},
        sections:text.sections.map(row=>({...row,revision:basis.sections[row.section]}))},
      appearance:{revision:basis.appearance,appearance},
      methodPairs:{revision:basis.methodPairs,entries:methodPairs},
      files:{revision:basis.files,references:files},
    };
    const next={siteId,requestId,sourceVersionId,digest,basis,destination:plan.destination};
    const audit={action:plan.auditAction,actorId:subject.uid,siteId,requestId,sourceVersionId,before:expected,after:basis};
    await tx.persist({draft,receipt:next,audit});
    if(!await tx.authorize(subject))deny();
    return structuredClone(next);
  });
}

export function restoreJ5PrivateDraft(repo,scope,input){
  return executeRestore(repo,scope,input,false);
}

export async function reconcileJ5PrivateRestore(repo,scope,input){
  const receipt=await executeRestore(repo,scope,input,true);
  return receipt?{state:'confirmed',receipt}:{state:'unknown'};
}
