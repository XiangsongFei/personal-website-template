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
export function pilotSites(env){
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
