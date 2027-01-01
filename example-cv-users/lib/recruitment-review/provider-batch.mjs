// Fourth trial allocation. The operator supplies approved, non-secret
// reconciliation metadata. Identity, budget and inputs never come from a browser.
import {uuid} from '../business/protocol.mjs';
import {createHash} from 'node:crypto';
const fields=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).every(k=>keys.includes(k));
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
export const providerSlot='provider-independent-v1';
export const ledger=p=>p.providerBatch?providerSlot:p.mode;
export function validBatch(p){
 const b=p.providerBatch,r=p.providerReview;
 return !!(p.mode==='provider'&&!Object.hasOwn(p,'funding')&&!Object.hasOwn(p,'simulatedReviewer')&&
   fields(b,['batchId','approvedNanoUSD','requestLimit','accountedDigest','approved','enabled'])&&
   uuid(b.batchId)&&sha(b.accountedDigest)&&b.approvedNanoUSD===5000000000&&b.requestLimit===100&&
   b.approved===true&&b.enabled===true&&p.cap<=b.approvedNanoUSD&&p.requests<=b.requestLimit&&
   fields(r,['exclusive','verifiedPrices','syntheticOnly','verifiedSubjects','sourceDigests'])&&
   r.exclusive===true&&r.verifiedPrices===true&&r.syntheticOnly===true&&r.verifiedSubjects===true&&
   (r.sourceDigests===undefined||Array.isArray(r.sourceDigests)&&r.sourceDigests.length<=32&&
    r.sourceDigests.every(sha)&&new Set(r.sourceDigests).size===r.sourceDigests.length));
}
export function allowedSynthetic(p,cmd){
 if(!p.providerBatch||cmd.brief===undefined)return true;
 const digest=createHash('sha256').update(cmd.brief,'utf8').digest('hex');
 return p.providerReview.sourceDigests?.includes(digest)===true;
}
// A new UUID, organisation, accounting chain or allocation cannot reset this object.
// Changes to model, hold, prices or source allow-list require a new staff approval
// via planStamp. Each still consumes the same permanent ledger.
export function allocation(p){
 const {batchId,approvedNanoUSD,requestLimit,accountedDigest}=p.providerBatch;
 return [providerSlot,batchId,accountedDigest,approvedNanoUSD,requestLimit,p.org,p.owner,p.hr??null,p.reviewer,p.requests,p.cap];
}
