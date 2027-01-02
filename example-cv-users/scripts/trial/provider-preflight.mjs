// Static checklist. No network, credential reads, provider calls or approval writes.
// Input is a manually prepared metadata projection, never an environment dump.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validateTrial,configuredTrial,available,trialOrg} from '../../lib/recruitment-review/trial.mjs';
import {ceiling} from '../../lib/recruitment-review/responses-wire.mjs';
import {tasks} from '../../lib/recruitment-prompts/instructions.mjs';
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
export function preflight(input,now=Date.now(),routeSpec){
 const blocked=[];
 const result=()=>({stage:blocked.length?'BLOCKED':'STATIC_CHECKS_PASS',execution:'NOT_RUN',blocked,
   tasks:Object.keys(tasks),modelCalls:0,automaticRetry:false,approval:'NOT_VERIFIED',binding:'NOT_VERIFIED'});
 if(!exact(input,['plan','projection'])||!exact(input.projection,[
  'mode','workspace','bindingName','allocationDigest','batchId','dedicatedEnterpriseBindingRecorded',
  'dedicatedRecruitmentBindingRecorded','independentApprovalRecorded','formalReviewSeatRecorded','isolated','noExternalContact','remainingCalls','remainingNanoUSD'])){
  blocked.push('METADATA_REQUIRED');return result();
 }
 const {plan,projection:m}=input;
 if(!validateTrial(plan)||plan.until<=now||plan.mode!=='provider'||plan.providerBatch?.policy!=='independent-pilot-v2'||
    !configuredTrial({ECV_REVIEW_TRIAL:JSON.stringify(plan)})){
  blocked.push('INDEPENDENT_PLAN_REQUIRED');return result();
 }
 if(m.isolated!==true||m.noExternalContact!==true)blocked.push('ISOLATED_SYNTHETIC_ONLY');
 const grouped=routeSpec!==undefined;
 const name=grouped?'ECV_RECRUITMENT_AI_KEY':'ECV_TRIAL_ENTERPRISE_KEY';
 if(m.bindingName!==name||(grouped?m.dedicatedRecruitmentBindingRecorded:m.dedicatedEnterpriseBindingRecorded)!==true||
  Object.hasOwn(m,grouped?'dedicatedEnterpriseBindingRecorded':'dedicatedRecruitmentBindingRecorded'))blocked.push('ENTERPRISE_BINDING_RECORD_REQUIRED');
 if(m.independentApprovalRecorded!==true||m.formalReviewSeatRecorded!==true)blocked.push('FORMAL_APPROVAL_RECORD_REQUIRED');
 // Use an in-memory dummy binding solely to compare public routing metadata.
 const metadataMatches=available({ECV_REVIEW_MODE:m.mode,ECV_REVIEW_ORGS:m.workspace,
  ECV_TRIAL_PROVIDER:m.batchId,ECV_TRIAL_ALLOCATION_DIGEST:m.allocationDigest,
  ECV_REVIEW_STATE:{getByName(){throw Error('NOT_CALLED');}},[name]:'offline-sentinel',
  ...(grouped?{ECV_AI_PURPOSE_ROUTES:JSON.stringify(routeSpec)}:{})},plan);
 if(!metadataMatches)blocked.push('ROUTING_METADATA_MISMATCH');
 const remaining=m.remainingCalls,amount=m.remainingNanoUSD,n=Object.keys(tasks).length;
 if(!Number.isSafeInteger(remaining)||remaining<n||remaining>plan.requests||
    !Number.isSafeInteger(amount)||amount>plan.cap||amount/n<plan.hold)blocked.push('INSUFFICIENT_RECORDED_REMAINING_FOR_SIX');
 if(ceiling(plan.rate)>plan.hold)blocked.push('RESERVATION_BELOW_RATE_CEILING');
 return result();
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 // Explicit named file only. Do not follow defaults from process environment.
 try{
  if(process.argv.length!==3)throw Error('INPUT');
  const raw=readFileSync(process.argv[2],'utf8');
  if(raw.length>8192)throw Error('INPUT');
  const result=preflight(JSON.parse(raw));
  console.log(JSON.stringify(result,null,2));
  if(result.blocked.length)process.exitCode=2;
 }catch{console.error('BLOCKED: use only a small, valid metadata JSON projection');process.exitCode=2;}
}
