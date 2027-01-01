// A file pilot is necessary but never sufficient for public display.
// Rules are operator-owned. Neither a browser nor a URL can select an owner.
import {assetId} from './contract.ts'
import {inFilePilot} from '../site/file-pilot.ts'
import {normalizeSlug} from '../publication/workspace-site.ts'

export function galleryOrigin(value){
 if(typeof value!=='string')return false
 const match=/^https:\/\/(?:sites\.example-cv\.com\/([a-z0-9-]+)|([a-z0-9-]+)\.sites\.example-cv\.com)$/.exec(value)
 return !!match&&!!normalizeSlug(match[1]??match[2])
}
function initialSites(env){
 if(!env.ECV_GALLERY_SITES||env.ECV_IMAGE_POLICY||env.ECV_FILE_WORKSPACE!=='private-pilot-v1'||
    !env.ECV_GALLERY_STATE?.idFromName||!env.USERS_PRIVATE_FILE_R2?.get||!env.USERS_PRIVATE_FILE_R2?.put||
    env.ECV_MEDIA_TRANSFER!==undefined&&env.ECV_MEDIA_TRANSFER!=='synthetic-v1')return []
 let rows
 try{rows=JSON.parse(env.ECV_GALLERY_SITES)}catch{return []}
 if(!Array.isArray(rows)||rows.length<1||rows.length>3)return []
 const sites=new Set([env.ECV_MEDIA_PILOT_SITE]),origins=new Set([env.ECV_GALLERY_ORIGIN]),owners=new Set()
 for(const row of rows){
  if(!row||!assetId(row.site)||!assetId(row.epoch)||!assetId(row.manifest)||!galleryOrigin(row.origin)||
   typeof row.enabled!=='boolean'||!Number.isSafeInteger(row.expiresAt)||row.expiresAt<=0||
   row.previous!==undefined&&(!assetId(row.previous)||row.previous===row.epoch)||
   !inFilePilot(env.ECV_FILE_TEST_DIGEST,row.ownerDigest)||
   sites.has(row.site)||origins.has(row.origin)||owners.has(row.ownerDigest))return []
  sites.add(row.site);origins.add(row.origin);owners.add(row.ownerDigest)
 }
 return rows
}
// Each additional seat is an explicit, independently expiring opt-in. The
// original three-member digest list is still validated by inFilePilot.
function checkedOwner(env,encoded,now){
 if(env.ECV_FILE_WORKSPACE!=='private-pilot-v1'||typeof encoded!=='string'||
    typeof env.ECV_FILE_TEST_DIGEST!=='string'||env.ECV_IMAGE_POLICY||
    env.ECV_MEDIA_TRANSFER!==undefined&&env.ECV_MEDIA_TRANSFER!=='synthetic-v1')return
 const list=env.ECV_FILE_TEST_DIGEST.split(',')
 if(list.length!==3||!inFilePilot(env.ECV_FILE_TEST_DIGEST,list[0]))return
 let row
 try{row=JSON.parse(encoded)}catch{return}
 if(!row||row.verified!==true||row.optIn!==true||typeof row.enabled!=='boolean'||
  !inFilePilot(row.ownerDigest,row.ownerDigest)||list.includes(row.ownerDigest)||
  !Number.isSafeInteger(row.expiresAt)||now>=row.expiresAt||
  !assetId(row.site)||row.site===env.ECV_MEDIA_PILOT_SITE||!galleryOrigin(row.origin)||
  row.origin===env.ECV_GALLERY_ORIGIN||!assetId(row.epoch)||!assetId(row.manifest)||
  row.previous!==undefined&&(!assetId(row.previous)||row.previous===row.epoch))return
 const existing=initialSites(env)
 if(existing.some(s=>s.site===row.site||s.origin===row.origin))return
 return row
}
export function verifiedOwner(env,now=Date.now()){
 return checkedOwner(env,env.ECV_VERIFIED_PHOTO_OWNER,now)
}
export function additionalOwners(env,now=Date.now()){
 const fourth=verifiedOwner(env,now)
 const fifth=checkedOwner(env,env.ECV_FIFTH_PHOTO_OWNER,now)
 const accepted=fourth?[fourth]:[]
 // Preserve a previously approved fourth owner when a fifth entry collides.
 if(fifth&&!accepted.some(row=>row.site===fifth.site||row.origin===fifth.origin||
  row.ownerDigest===fifth.ownerDigest||row.epoch===fifth.epoch||row.manifest===fifth.manifest)){
  accepted.push(fifth)
 }
 return accepted
}
export function pilotSites(env){
 const rows=initialSites(env)
 if(!env.ECV_GALLERY_STATE?.idFromName||!env.USERS_PRIVATE_FILE_R2?.get||!env.USERS_PRIVATE_FILE_R2?.put)return rows
 return [...rows,...additionalOwners(env)]
}
export function personalGallery(env,site){
 return pilotSites(env).find(row=>row.site===site)
}
export function personalKey({site,epoch,manifest},digest){
 return 'ecv-portfolio-v2/'+site+'/'+epoch+'/'+manifest+'/'+digest+'.png'
}

// An expired or paused photo lease cannot prevent a text publication.
// No pending consent is prepared; a newly committed text snapshot retires
// existing media even if the pause started between prepare and commit.
export function personalAction(profile,op,event,now=Date.now()){
 if(!profile||profile.enabled&&now<profile.expiresAt)return op
 if(op==='prepare'||op==='owner-choice'&&event.decision===null)return 'text-only'
 if(op==='commit'&&event.action==='publish')return 'restore'
 return op
}
