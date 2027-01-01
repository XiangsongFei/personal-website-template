import {available,configuredTrial} from '../recruitment-review/trial.mjs'
import {uuid} from '../business/protocol.mjs'

// Presentation only. The caller has independently revalidated the session.
// This switch must never authorize a command, issue credentials or grant a role.
export function enterprisePreview(env:object,user:{id:string,passwordPurpose:boolean}|null|undefined,now=Date.now()){
 if(!user?.passwordPurpose||!uuid(user.id))return false
 const raw=Reflect.get(env,'ECV_ENTERPRISE_PREVIEW')
 if(typeof raw!=='string'||raw.length>256)return false
 try{
  const p=JSON.parse(raw)
  if(!p||Object.keys(p).sort().join()!=='mode,owner,until'||p.mode!=='synthetic-owner-v1'||
   p.owner!==user.id||!Number.isSafeInteger(p.until)||p.until<=now)return false
  // An installed trial additionally owns the identity boundary. Never let
  // a stale independent navigation pin override a stopped or changed trial.
  if(['ECV_REVIEW_TRIAL','ECV_REVIEW_MODE','ECV_REVIEW_ORGS','ECV_TRIAL_PROVIDER','ECV_REVIEW_STATE']
    .some(key=>Reflect.get(env,key)!==undefined)){
   const plan=configuredTrial(env)
   return !!plan&&plan.mode==='simulated'&&plan.owner===user.id&&plan.until>now&&available(env,plan)
  }
  return true
 }catch(error){
  if(error instanceof SyntaxError)return false
  throw error
 }
}
