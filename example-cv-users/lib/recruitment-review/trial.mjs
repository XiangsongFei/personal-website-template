import {routeName} from '../ai/purpose-routes.mjs';
// A fixed virtual room, never a row in the employer or talent database.
// Its identity must not change on config edits, version switches or restarts.
import {uuid} from '../business/protocol.mjs'
import {validBatch,independent as separateApproval} from './provider-batch.mjs'
import {ceiling} from './responses-wire.mjs'

export const trialOrg='7988ee6a-057a-456e-a557-7445f05368da'
export const trialName='晴港工作室 · 虚构测试企业 / Fictional test workspace'
export const carry=Object.freeze({batch:'third',calls:32,heldNanoUSD:3544528000})
export const jobs=[
 {id:'ef71ef84-c752-492e-a784-971ffac9efd0',revision:1,title:'数据记录员 / Data recorder',
  spec:{roles:['analyst'],skills:['sql'],cities:[],type:[],years:null}},
 {id:'df07f867-53e4-4119-92fd-61b6e05b3475',revision:1,title:'原型助理 / Prototype assistant',
  spec:{roles:['frontend'],skills:['react'],cities:[],type:[],years:null}}
]
export const sample={id:'a4c2630e-aeac-4a36-829a-daaf54ceec93',revision:1,contact:true,
 projects:'虚构项目：制作了校园客流图表。',experience:'Compiled fictional project reports.',
 education:'虚构学园信息设计课程。',skills:['sql']}
const exact=(x,allowed)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>allowed.includes(k))
const pos=n=>Number.isSafeInteger(n)&&n>0
export function roleOf(p,id){
 if(!uuid(id))return null
 if(id===p.owner)return 'owner'
 if(id===p.hr)return 'hr'
 if(p.simulatedReviewer)return p.mode==='simulated'&&id===p.simulatedReviewer.id?'simulation_review':null
 return id===p.reviewer?'review':null
}
export function validateTrial(p){
 if(!exact(p,['org','owner','reviewer','simulatedReviewer','hr','until','mode','requests','cap','hold','funding','rate','providerBatch','providerReview'])||
    p.org!==trialOrg||!pos(p.until)||!pos(p.requests)||!pos(p.cap)||
    (!separateApproval(p.providerBatch)&&(p.requests>100||
    p.cap>(Object.hasOwn(p,'providerBatch')?5000000000:3000000000)))||!pos(p.hold)||p.hold>p.cap)return false
 // A separate schema keeps old formal stamps valid. Test assignments cannot
 // be reinterpreted as staff, including by an older Worker.
 const test=Object.hasOwn(p,'simulatedReviewer'),r=p.simulatedReviewer
 if(test&&(p.mode!=='simulated'||Object.hasOwn(p,'reviewer')||
    !exact(r,['id','appointment','expiresAt'])||!pos(r.expiresAt)||r.expiresAt>p.until))return false
 const ids=[p.owner,...(test?[r.id,r.appointment]:[p.reviewer]),...(p.hr===undefined?[]:[p.hr]),p.org]
 if(!ids.every(uuid)||new Set(ids).size!==ids.length)return false
 const independent=Object.hasOwn(p,'providerBatch')||Object.hasOwn(p,'providerReview')
 if(independent&&!validBatch(p))return false
 if(p.mode==='simulated')return !Object.hasOwn(p,'rate')&&!Object.hasOwn(p,'funding')
 const f=p.funding
 if(p.mode!=='provider'||!independent&&(!exact(f,['ticket','exclusive','verifiedPrices','openingCalls','openingHeld','approvedTotal'])||
    !uuid(f.ticket)||f.exclusive!==true||f.verifiedPrices!==true||f.openingCalls!==carry.calls||
    f.openingHeld!==carry.heldNanoUSD||p.requests>100-carry.calls||
    !pos(f.approvedTotal)||p.cap>f.approvedTotal-carry.heldNanoUSD)||
    !exact(p.rate,['model','priceId','inputRate','outputRate','maxInput','maxOutput'])||
    typeof p.rate.priceId!=='string'||!/^[a-zA-Z0-9._-]{1,80}$/.test(p.rate.priceId))return false
 try{return p.hold>=ceiling(p.rate)}
 catch(error){
  if(['RATE_CARD_REQUIRED','PROVIDER_EVIDENCE'].includes(error.message))return false
  throw error
 }
}

export function configuredTrial(env){
 if(typeof env.ECV_REVIEW_TRIAL!=='string'||env.ECV_REVIEW_TRIAL.length>4096)return null
 try{
  const p=JSON.parse(env.ECV_REVIEW_TRIAL)
  return validateTrial(p)?p:null
 }catch(error){
  if(error instanceof SyntaxError)return null
  throw error
 }
}
export function available(env,p){
 return !!p&&p.until>Date.now()&&env.ECV_REVIEW_MODE==='private-v1'&&env.ECV_REVIEW_ORGS===trialOrg&&
  env.ECV_REVIEW_SERVICE===undefined&&env.ECV_REVIEW_TRANSPORT===undefined&&env.ECV_REVIEW_ORIGIN===undefined&&
  !!env.ECV_REVIEW_STATE?.getByName&&
  (p.mode==='simulated'?env.ECV_TRIAL_PROVIDER===undefined:
    p.providerBatch?validBatch(p)&&env.ECV_TRIAL_PROVIDER===p.providerBatch.batchId&&
      (separateApproval(p.providerBatch)?env.ECV_TRIAL_ALLOCATION_DIGEST===p.providerBatch.approvalDigest:
       env.ECV_TRIAL_ACCOUNTED_DIGEST===p.providerBatch.accountedDigest)&&
      (env.ECV_AI_PURPOSE_ROUTES===undefined||(separateApproval(p.providerBatch)&&
       ![p.org,p.owner,p.hr,p.reviewer].includes(p.providerBatch.batchId)))&&
      !!routeName(env,'enterprise',p.providerBatch.batchId):
    env.ECV_AI_PURPOSE_ROUTES===undefined&&env.USERS_MODE!=='production'&&env.ECV_TRIAL_PROVIDER===p.funding.ticket&&!!routeName(env,'enterprise'))
}
export const roomName='synthetic-enterprise/v1/'+trialOrg
export const planStamp=p=>JSON.stringify([p.org,p.owner,p.hr??null,p.reviewer,p.until,p.mode,p.requests,p.cap,p.hold,p.funding??null,p.rate??null,
 ...(p.providerBatch?['independent-provider-v1',p.providerBatch,p.providerReview]:[]),
 ...(p.simulatedReviewer?['simulation-review-v1',p.simulatedReviewer.id,
  p.simulatedReviewer.appointment,p.simulatedReviewer.expiresAt]:[])])
