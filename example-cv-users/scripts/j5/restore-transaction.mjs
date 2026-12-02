import {deny,exact,uuid} from '../../lib/business/protocol.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';
import {planJ5PrivateRestore} from './site-version-contract.mjs';
import {j5RevisionAxes,runJ5VersionCommand,validJ5Revision} from './version-transaction.mjs';

function nextRevision(current){
  if(!validJ5Revision(current+1))deny('REVISION_EXHAUSTED',409);
  return current+1;
}

// persist stages the private draft, immutable revision history, audit and
// receipt together. Exact asset versions stay protected through commit.
async function executeRestore(repo,scope,input,readOnly){
  const {requestId,sourceVersionId,expected}=exact(input,['requestId','sourceVersionId','expected']);
  if(!uuid(sourceVersionId))deny('INVALID_INPUT',400);
  return runJ5VersionCommand(repo,scope,'j5-private-restore-v1',{requestId,sourceVersionId,expected},readOnly,
    receipt=>receipt.sourceVersionId===sourceVersionId,stageRestore);
}

async function stageRestore(tx,{uid,siteId},{requestId,sourceVersionId,expected},digest){
  const target=await tx.siteVersion(sourceVersionId);
  if(target?.id!==sourceVersionId||target.siteId!==siteId)deny('VERSION_UNAVAILABLE',404);
  const current=await tx.currentDraft();
  if(current?.siteId!==siteId)deny('DRAFT_UNAVAILABLE',503);
  const plan=await planJ5PrivateRestore({siteId,requestId,target,current,expected,
    isVersionReadable:ref=>tx.isVersionReadable(ref)});
  const basis={
    siteId,
    ...Object.fromEntries(j5RevisionAxes.map(key=>[key,nextRevision(expected[key])])),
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
  const audit={action:plan.auditAction,actorId:uid,siteId,requestId,sourceVersionId,before:expected,after:basis};
  await tx.persist({draft,receipt:next,audit});
  return next;
}

export function restoreJ5PrivateDraft(repo,scope,input){
  return executeRestore(repo,scope,input,false);
}

export async function reconcileJ5PrivateRestore(repo,scope,input){
  const receipt=await executeRestore(repo,scope,input,true);
  return receipt?{state:'confirmed',receipt}:{state:'unknown'};
}
