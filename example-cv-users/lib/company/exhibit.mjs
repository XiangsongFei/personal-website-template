// Opt-in exhibition of one already published fictional text revision. This
// contract is not accepted by the editor, jobs, media or reviewer gateways.
import {createHash} from 'node:crypto'
import {configuredTrial,planStamp,roomName,trialOrg} from '../recruitment-review/trial.mjs'
import {virtualSlug,virtualAddressRoom,virtualSiteRoom} from './virtual.mjs'
import {matchId} from './model.ts'

export function anniversary(ms){
 const d=new Date(ms)
 return d.setUTCFullYear(d.getUTCFullYear()+10)
}
const parse=raw=>{
 if(typeof raw!=='string'||raw.length>2048)return null
 try{return JSON.parse(raw)}catch(e){if(e instanceof SyntaxError)return null;throw e}
}
// Objects may run the previous deployment while the caller already serves
// the next one. Stage only their ability to check the exact v9 receipt.
// HTTP readers still require ECV_VIRTUAL_EXHIBIT. An explicit stop wins.
export function storageExhibition(env,now=Date.now()){
 const active=env.ECV_VIRTUAL_EXHIBIT
 return validateExhibition(env,active===undefined?env.ECV_VIRTUAL_STORAGE_STAGE:active,now)
}
export function exhibition(env,now=Date.now()){
 return validateExhibition(env,env.ECV_VIRTUAL_EXHIBIT,now)
}
function validateExhibition(env,raw,now){
 const pin=parse(raw),lease=parse(env.ECV_VIRTUAL_PUBLISHER)
 const p=configuredTrial(env)
 if(!pin||!lease||!p?.simulatedReviewer||p.mode!=='simulated'||env.ECV_REVIEW_MODE!=='private-v1'||
    env.ECV_REVIEW_ORGS!==trialOrg||env.ECV_TRIAL_PROVIDER!==undefined||
    [env.ECV_COMPANY_SITES,env.ECV_COMPANY_MODE,env.ECV_COMPANY_REGISTRY,env.ECV_COMPANY_APPROVALS,
     env.ECV_COMPANY_ADDRESS_MODE,env.ECV_COMPANY_PUBLIC,env.ECV_REVIEW_SERVICE,env.ECV_REVIEW_TRANSPORT,env.ECV_REVIEW_ORIGIN].some(v=>v!==undefined))return null
 if(Object.keys(pin).sort().join()!=='approval,confirmed,epoch,expiresAt,issuedAt,mode,origin,publicationId,receipt,version'||
    pin.version!==9||pin.mode!=='fictional-text-v1'||pin.confirmed!==true||pin.origin!==env.ECV_COMPANY_ORIGIN||
    !['https://sites.example-cv.com','https://example-cv.com','https://website.example.invalid'].includes(pin.origin)||
    ![pin.approval,pin.receipt,pin.publicationId].every(matchId)||
    ![pin.version,pin.epoch,pin.issuedAt,pin.expiresAt,lease.issuedAt,lease.validUntil].every(x=>Number.isSafeInteger(x)&&x>0)||
    lease.org!==trialOrg||lease.owner!==p.owner||lease.approval!==pin.approval||lease.receipt!==pin.receipt||
    lease.slug!==virtualSlug||lease.mode!=='virtual-site-v1'||lease.confirmed!==true||lease.epoch!==pin.epoch||
    lease.issuedAt>pin.issuedAt||pin.issuedAt>=lease.validUntil||lease.validUntil-lease.issuedAt>86400000||
    lease.validUntil>Math.min(p.until,p.simulatedReviewer.expiresAt)||
    pin.issuedAt>now||pin.expiresAt<=now||pin.expiresAt<=lease.validUntil||
    !Number.isFinite(anniversary(lease.validUntil))||pin.expiresAt>anniversary(lease.validUntil))return null
 return {...pin,owner:p.owner,org:trialOrg,oldEnd:lease.validUntil,slug:virtualSlug,
  appointment:p.simulatedReviewer.appointment,reviewer:p.simulatedReviewer.id,
  stamp:createHash('sha256').update(JSON.stringify(planStamp(p))).digest('hex')}
}

export function confirmed(storage,pin){
 const row=storage.sql.exec('SELECT * FROM simulation_decisions ORDER BY version DESC LIMIT 1').toArray()[0]
 return !!pin&&row?.receipt===pin.receipt&&row.appointment===pin.appointment&&row.actor===pin.reviewer&&
  row.stamp===pin.stamp&&row.action==='grant'&&row.state==='test_only'&&row.at<=pin.issuedAt
}
export function textOnly(storage,pin){
 const s=parseStored(storage,'company_site')
 const live=s?.live,r=live?.receipt
 if(!pin||!r||!Number.isSafeInteger(r.at)||s.epoch!==pin.epoch||live.slug!==virtualSlug||live.expires!==pin.oldEnd||
    r.id!==pin.publicationId||r.at>pin.issuedAt||r.version!==pin.version||r.team!==false||r.contact!==false||
    Object.keys(live.grants).length!==0)return null
 return live.draft
}
function parseStored(storage,table){
 const row=storage.sql.exec('SELECT body FROM '+table+' WHERE k=1').toArray()[0]
 return row?JSON.parse(row.body):null
}
export function published(storage,pin){
 const s=parseStored(storage,'website_address'),r=s?.record
 return !!pin&&s?.lease===pin.epoch&&s.last===pin.version&&r?.epoch===pin.epoch&&r.org===trialOrg&&
  r.slug===virtualSlug&&r.state==='published'&&r.publicationId===pin.publicationId
}
export async function exhibitionRead(env,pin){
 const review=env.ECV_REVIEW_STATE.getByName(roomName)
 const directory=env.ECV_COMPANY_ADDRESSES.getByName(virtualAddressRoom(pin))
 const site=env.ECV_COMPANY_STORE.getByName(virtualSiteRoom(pin))
 const current=async()=>await review.exhibitCurrent(pin.publicationId)===true&&await directory.exhibitCurrent(pin.publicationId)===true
 if(!await current())return null
 const draft=await site.exhibitText(pin.publicationId)
 if(!draft||!await current()||Date.now()>=pin.expiresAt)return null
 return draft
}
