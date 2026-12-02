import {deny,exact,sha256,uuid} from '../../lib/business/protocol.mjs';
import {textSections} from '../../lib/editor/resume-text.ts';

export const j5RevisionAxes=['introduction','appearance','methodPairs','files'];
export const validJ5Revision=value=>Number.isSafeInteger(value)&&value>=0;

// Every adapter method must share a transaction, a consistent site view and
// authorization that remains protected through commit. Persist methods stage
// all effects and the adapter rolls them back on any exception.
export async function runJ5VersionCommand(repo,scope,operation,input,readOnly,validateReceipt,stage){
  const {uid,sid,siteId}=exact(scope,['uid','sid','siteId']);
  const {requestId,expected}=input;
  exact(expected,['siteId','sections',...j5RevisionAxes]);
  const sections=exact(expected.sections,textSections);
  if(![uid,sid,siteId,requestId].every(uuid)||expected.siteId!==siteId||
    !j5RevisionAxes.every(key=>validJ5Revision(expected[key]))||
    !textSections.every(key=>validJ5Revision(sections[key]))){
    deny('INVALID_INPUT',400);
  }
  const subject={uid,sid,siteId};
  const basis={
    siteId,
    ...Object.fromEntries(j5RevisionAxes.map(key=>[key,expected[key]])),
    sections:Object.fromEntries(textSections.map(key=>[key,sections[key]])),
  };
  const command={...input,expected:basis};
  const digest=await sha256(new TextEncoder().encode(JSON.stringify({operation,subject,command})));
  return repo.transaction(siteId,async tx=>{
    if(!await tx.authorize(subject))deny();
    const existing=await tx.receipt(subject,requestId);
    if(existing){
      if(existing.siteId!==siteId||existing.requestId!==requestId||existing.digest!==digest||!validateReceipt(existing)){
        deny('IDEMPOTENCY_CONFLICT',409);
      }
      if(!await tx.authorize(subject))deny();
      return structuredClone(existing);
    }
    if(readOnly)return null;
    const receipt=await stage(tx,subject,command,digest);
    if(!await tx.authorize(subject))deny();
    return structuredClone(receipt);
  });
}
