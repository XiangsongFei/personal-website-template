// Explicit synthetic-site option. Never promote a private pilot or expose a raw object.
import {assetId}from'./contract.ts'
export function nativeService(env){
 const {ECV_MEDIA_PILOT_SITE:site,ECV_GALLERY_STATE:ns,ECV_GALLERY_EPOCH:epoch,ECV_GALLERY_MANIFEST:manifest}=env
 if(!ns?.idFromName||env.ECV_IMAGE_POLICY||env.ECV_FILE_WORKSPACE!=='private-pilot-v1'||
  env.ECV_MEDIA_TRANSFER!=='synthetic-v1'||!assetId(site)||!assetId(epoch)||!assetId(manifest))return
 return ns.get(ns.idFromName('portfolio/v1/'+site))
}
