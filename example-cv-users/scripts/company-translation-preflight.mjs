// Offline checks only. No process.env, credential lookup, remote service or ticket issuer.
import {createHash} from 'node:crypto';
import {virtualPlan,publisherAllowed} from '../lib/company/virtual.mjs';
import {translationPlan} from '../lib/company/translation.mjs';
import {planStamp,trialOrg} from '../lib/recruitment-review/trial.mjs';

const verdict=reason=>({offlineOnly:true,activation:false,code:reason});
const closed=()=>{throw Error('OFFLINE');};
const binding={getByName:closed};
const permitted=['trial','preview','lease','status','translation','approval','bindings','used','requested'];
export function inspect(m,routeSpec){
 try{
  if(!m||Object.keys(m).length!==permitted.length||!Object.keys(m).every(k=>permitted.includes(k)))return verdict('MANIFEST');
  const {trial,preview,lease,status,translation,approval,bindings,used,requested}=m;
  const grouped=routeSpec!==undefined;
  const bindingName=grouped?'USERS_OWNER_AI_OPENAI_KEY':'ECV_COMPANY_TRANSLATION_KEY';
  const names=['ECV_COMPANY_STORE','ECV_COMPANY_ADDRESSES','ECV_REVIEW_STATE',bindingName];
  if(!Array.isArray(bindings)||bindings.length!==names.length||!names.every(n=>bindings.includes(n)))return verdict('BINDINGS');
  const env={ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:trialOrg,ECV_REVIEW_TRIAL:JSON.stringify(trial),
   ECV_ENTERPRISE_PREVIEW:JSON.stringify(preview),ECV_VIRTUAL_PUBLISHER:JSON.stringify(lease),
   ECV_COMPANY_STORE:binding,ECV_COMPANY_ADDRESSES:binding,ECV_REVIEW_STATE:binding};
  const plan=virtualPlan(env);
  if(!plan)return verdict('LEASE_OR_REVIEWER');
  const stamp=createHash('sha256').update(JSON.stringify(planStamp(trial))).digest('hex');
  if(!publisherAllowed(plan,plan.owner,status)||status.stamp!==stamp||!Number.isSafeInteger(status.version)||
    status.version<1||!Number.isSafeInteger(status.receipt.at)||status.receipt.at<=0)return verdict('DECISION');
  if(!approval||approval.state!=='active'||!Number.isSafeInteger(approval.issuedAt)||
   [trial.hr,trial.simulatedReviewer.id,trial.simulatedReviewer.appointment].includes(approval.ticket))return verdict('TICKET_STATE');
  const gate=translationPlan({...env,[bindingName]:'offline-placeholder-not-a-key',
    ...(grouped?{ECV_AI_PURPOSE_ROUTES:JSON.stringify(routeSpec)}:{}),
    ECV_COMPANY_TRANSLATION:JSON.stringify(translation),ECV_COMPANY_TRANSLATION_APPROVAL:JSON.stringify(approval)},plan,plan.owner);
  if(gate?.mode!=='provider'||!gate.ticket)return verdict('TRANSLATION_SCOPE');
  if(!Number.isSafeInteger(used)||!Number.isSafeInteger(requested)||used<0||requested<1||used+requested>gate.cap)return verdict('CAP');
  return {...verdict('METADATA_MATCH_ONLY'),remainingBeforeBatch:gate.cap-used};
 }catch{return verdict('MANIFEST');}
}
if(import.meta.main){
 let result=verdict('INVALID_INPUT');
 try{
  let size=0;const buffers=[];
  for await(const chunk of process.stdin){
   size+=chunk.length;if(size>24576)throw Error('SIZE');
   buffers.push(chunk);
  }
  result=inspect(JSON.parse(Buffer.concat(buffers).toString('utf8')));
 }catch{/* Never echo input, nested fields, parse errors or file locations. */}
 console.log(JSON.stringify(result));
 process.exitCode=result.code==='METADATA_MATCH_ONLY'?0:2;
}
