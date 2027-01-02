import {protectedExhibit,recordStop} from '../company/display-stop.mjs'
import {available,roleOf,configuredTrial,trialOrg,roomName,planStamp} from './trial.mjs'

// Called only after the existing session, origin, workspace scope and signed
// account checks. Never route the virtual org to an employment database.
export function trialMember(env,actor){
 const plan=configuredTrial(env)
 const role=plan&&roleOf(plan,actor)
 return role==='owner'||role==='hr'||role==='simulation_review'
}
export function trialCommand(env,actor,input){
 return input?.op==='trialReview'||input?.org===trialOrg||trialMember(env,actor)
}
const deny=status=>({status,body:{unavailable:true}})
export async function trialGateway(env,actor,input,read){
 const p=configuredTrial(env)
 if(!available(env,p))return deny(404)
 const role=roleOf(p,actor)
 if(!role)return deny(403)
 const modules=input.op==='modules'
 if((role==='review'||role==='simulation_review')&&input.op!=='trialReview')return deny(403)
 if(modules&&Object.keys(input).length!==1)return deny(400)
 if(!modules&&(!['reviewMaterial','trialReview'].includes(input.op)||input.org!==trialOrg))return deny(403)
 const check=async()=>{
  const m=await read({op:'modules'})
  if(!Array.isArray(m.stages)||!m.stages.includes(9)||!m.stages.includes(11))return null
  if(role==='review')return m.duty==='review'?m:null
  if(m.duty!==null)return null
  if(p.simulatedReviewer){
   // Visibility-filtered directories cannot prove that an identity has no
   // memberships. Request only the two predicates, never a directory.
   const scope=await read({op:'simReviewerScope',reviewer:p.simulatedReviewer.id})
   if(scope?.actorClear!==true)return null
   const ownerControl=role==='owner'&&input.op==='trialReview'&&['status','revokeReviewer'].includes(input.action)
   if(!ownerControl&&(scope.reviewerClear!==true||Date.now()>=p.simulatedReviewer.expiresAt))return null
   return m
  }
  // Dedicated accounts only, and no memberships of real organizations.
  const orgs=await read({op:'organizations',page:0})
  return Array.isArray(orgs)&&!orgs.length?m:null
 }
 const m=await check()
 if(!m)return deny(403)
 const stub=()=>env.ECV_REVIEW_STATE.getByName(roomName)
 const cmd=modules?{op:'trialReview',org:trialOrg,action:'status'}:input
 // Do not record a stop on an unconfirmed or stale request. Once the
 // external stop commits it is deliberately never undone by an app failure.
 if(p.simulatedReviewer&&protectedExhibit(env)&&cmd.op==='trialReview'&&
   (cmd.action==='stop'||cmd.action==='revokeReviewer')){
  if(cmd.confirmed!==true||role!==(cmd.action==='stop'?'simulation_review':'owner'))return deny(403)
  const prior=await stub().run(actor,planStamp(p),{op:'trialReview',org:trialOrg,action:'status'},m.stages)
  if(prior.status!==200||prior.body.stamp!==cmd.stamp||prior.body.version!==cmd.expected)return deny(409)
  if(prior.body.receipt?.action==='grant'&&!await recordStop(env,p.owner))return deny(503)
 }
 const result=await stub().run(actor,planStamp(p),cmd,m.stages)
 if(result.status===422&&input.op==='reviewMaterial'&&input.action==='generate'&&['OUTPUT_TRUNCATED','NO_USABLE_OUTPUT'].includes(result.body?.code))
  return {status:422,body:{unavailable:true,code:result.body.code,retry:false}}
 if(result.status!==200)return deny(result.status)
 if(modules){
  const testRoom=result.body
  if(testRoom.card&&!m.stages.includes(10))testRoom.card={...testRoom.card,contact:false}
  return {status:200,body:{stages:m.stages,duty:null,testRoom}}
 }
 if(cmd.op==='reviewMaterial'){
  if(result.body?.request!==cmd.request||result.body?.action!==cmd.action||
     !Number.isSafeInteger(result.body?.version))return deny(503)
  const again=await check()
  if(!again||JSON.stringify(again.stages)!==JSON.stringify(m.stages))return deny(403)
  const current=await stub().run(actor,planStamp(p),{op:'trialReview',org:trialOrg,action:'status'},again.stages)
  if(current.status!==200||current.body.state!=='test_only'||current.body.version!==result.approval)return deny(403)
 }
 return {status:200,body:result.body}
}
