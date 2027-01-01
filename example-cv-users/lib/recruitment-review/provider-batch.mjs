// A pilot approval or a legacy reconciliation can select exactly one allocation. Identity, budget and inputs never come from a browser.
import {uuid} from '../business/protocol.mjs';
import {createHash} from 'node:crypto';
const fields=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).every(k=>keys.includes(k));
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
export const providerSlot='provider-independent-v1';
export const ledger=p=>p.providerBatch?providerSlot:p.mode;
export const independent=b=>b?.policy==='independent-pilot-v2';
function terms(b){
 if(!b||!uuid(b.batchId))return false;
 if(!independent(b))return fields(b,['batchId','approvedNanoUSD','requestLimit','accountedDigest','approved','enabled'])&&
    sha(b.accountedDigest)&&b.approvedNanoUSD===5000000000&&b.requestLimit===100;
 return fields(b,['policy','batchId','approvedNanoUSD','requestLimit','approvalDigest','approved','enabled'])&&
   sha(b.approvalDigest)&&Number.isSafeInteger(b.approvedNanoUSD)&&b.approvedNanoUSD>0&&
   Number.isSafeInteger(b.requestLimit)&&b.requestLimit>0&&
   b.requestLimit<=Math.floor(Number.MAX_SAFE_INTEGER/b.approvedNanoUSD);
}
export function validBatch(p){
 const b=p.providerBatch,r=p.providerReview;
 return !!(p.mode==='provider'&&!Object.hasOwn(p,'funding')&&!Object.hasOwn(p,'simulatedReviewer')&&
   terms(b)&&
   b.approved===true&&b.enabled===true&&p.cap<=b.approvedNanoUSD&&p.requests<=b.requestLimit&&
   fields(r,['exclusive','verifiedPrices','syntheticOnly','verifiedSubjects','sourceDigests','interactive'])&&
   r.exclusive===true&&r.verifiedPrices===true&&r.syntheticOnly===true&&r.verifiedSubjects===true&&
   (!Object.hasOwn(r,'interactive')||independent(b)&&r.interactive==='owner-fictional-v1')&&
   (r.sourceDigests===undefined||Array.isArray(r.sourceDigests)&&r.sourceDigests.length<=32&&
    r.sourceDigests.every(sha)&&new Set(r.sourceDigests).size===r.sourceDigests.length));
}
export function allowsDraft(p,actor){
 return actor===p.owner&&independent(p.providerBatch)&&p.providerReview?.interactive==='owner-fictional-v1';
}
export function allowedSynthetic(p,cmd,actor){
 if(!p.providerBatch||cmd.brief===undefined)return true;
 // Never lift the digest requirement for supplemental notes on an existing
 // job, any profile, the HR seat or a historical allocation.
 if(cmd.draftJob&&cmd.action==='generate'&&allowsDraft(p,actor)&&cmd.confirmed===true){
   const text=cmd.brief.normalize('NFKC');
   if(!/[@<>]|(?:https?|mailto|tel|data):|www\.|(?:\d[ ().+-]*){7}|微信|身份证|手机号|(?:resume|candidate)\s*:/iu.test(text))return true;
   return false;
 }
 const digest=createHash('sha256').update(cmd.brief,'utf8').digest('hex');
 return p.providerReview.sourceDigests?.includes(digest)===true;
}
// A new UUID, organisation, accounting chain or allocation cannot reset this object.
// Changes to model, hold, prices or source allow-list require a new staff approval
// via planStamp. Each still consumes the same permanent ledger.
export function allocation(p){
 const {batchId,approvedNanoUSD,requestLimit,accountedDigest}=p.providerBatch;
 const control=independent(p.providerBatch)?[p.providerBatch.policy,p.providerBatch.approvalDigest]:accountedDigest;
 return [providerSlot,batchId,control,approvedNanoUSD,requestLimit,p.org,p.owner,p.hr??null,p.reviewer,p.requests,p.cap];
}
