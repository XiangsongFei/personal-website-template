// A virtual publishing lease is independent of company certification. The
// application cannot create, grant or extend it. Its authority is the short
// operator lease AND the exact still-live simulated decision.
import {available,configuredTrial,planStamp,roomName,trialOrg} from '../recruitment-review/trial.mjs';
import {matchId} from './model.ts';
export const virtualSlug='fictional-studio';
export const virtualPath='/company/virtual/'+virtualSlug;
export const virtualSiteRoom=p=>'fictional-site/v1/'+trialOrg+'/'+p.owner+'/'+p.approval;
export const virtualAddressRoom=p=>'fictional-address/v1/'+virtualSlug+'/'+p.approval;

function parse(value){
 if(typeof value!=='string'||value.length>2048)return null;
 try{return JSON.parse(value);}
 catch(error){if(error instanceof SyntaxError)return null;throw error;}
}

export function virtualPlan(env){
 const lease=parse(env?.ECV_VIRTUAL_PUBLISHER);
 if(lease?.mode!=='virtual-site-v1'||lease.confirmed!==true||!matchId(lease.approval)||
    !matchId(lease.receipt)||lease.approval===lease.receipt||lease.org!==trialOrg||lease.slug!==virtualSlug||
    !Number.isSafeInteger(lease.epoch)||lease.epoch<1||!Number.isSafeInteger(lease.issuedAt)||
    !Number.isSafeInteger(lease.validUntil)||lease.validUntil-lease.issuedAt>86400000||
    Object.keys(lease).some(k=>!['mode','confirmed','approval','receipt','owner','org','slug','issuedAt','validUntil','epoch'].includes(k)))return;
 const p=configuredTrial(env),preview=parse(env.ECV_ENTERPRISE_PREVIEW);
 const now=Date.now();
 if(!available(env,p)||p.mode!=='simulated'||!p.simulatedReviewer||
    !preview||env.ECV_ENTERPRISE_PREVIEW.length>256||Object.keys(preview).sort().join()!=='mode,owner,until'||
    preview.mode!=='synthetic-owner-v1'||preview.owner!==p.owner||lease.owner!==p.owner||
    !Number.isSafeInteger(preview.until)||lease.issuedAt>now||lease.validUntil<=now||
    lease.validUntil>Math.min(preview.until,p.until,p.simulatedReviewer.expiresAt)||
    [p.owner,p.simulatedReviewer.id,p.simulatedReviewer.appointment,trialOrg].includes(lease.approval)||
    env.ECV_COMPANY_SITES!==undefined||env.ECV_COMPANY_MODE!==undefined||env.ECV_COMPANY_APPROVALS!==undefined||
    env.ECV_COMPANY_ADDRESS_MODE!==undefined||env.ECV_COMPANY_PUBLIC!==undefined||env.ECV_COMPANY_REGISTRY!==undefined||
    typeof env.ECV_COMPANY_STORE?.getByName!=='function'||typeof env.ECV_COMPANY_ADDRESSES?.getByName!=='function')return;
 return {...lease,virtual:true};
}

export function publisherAllowed(plan,actor,status){
 const receipt=status?.receipt;
 return !!plan&&actor===plan.owner&&plan.validUntil>Date.now()&&status?.org===trialOrg&&
    status.role==='owner'&&status.synthetic===true&&status.certified===false&&status.state==='test_only'&&
    status.mode==='simulated'&&receipt?.id===plan.receipt&&receipt.org===trialOrg&&receipt.action==='grant'&&
    receipt.mode==='simulated'&&receipt.state==='test_only'&&receipt.certified===false&&
    receipt.at<=plan.issuedAt&&receipt.version===status.version&&receipt.stamp===status.stamp;
}

export async function virtualLive(env,plan){
 const current=virtualPlan(env);
 if(!current||!plan||plan.approval!==current.approval||plan.epoch!==current.epoch)return false;
 const p=configuredTrial(env);
 const result=await env.ECV_REVIEW_STATE.getByName(roomName).run(p.owner,planStamp(p),
   {op:'trialReview',org:trialOrg,action:'status'},[9,11]);
 return result.status===200&&publisherAllowed(current,p.owner,result.body);
}
