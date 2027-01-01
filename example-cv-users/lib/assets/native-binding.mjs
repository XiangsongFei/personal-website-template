// Separate, site-bound consent objects. A private pilot alone opens nothing.
import {assetId}from'./contract.ts'
import {personalGallery}from'./gallery-pilots.mjs'
export function nativeService(env,target=env.ECV_MEDIA_PILOT_SITE){
 const {ECV_MEDIA_PILOT_SITE:site,ECV_GALLERY_STATE:ns,ECV_GALLERY_EPOCH:epoch,ECV_GALLERY_MANIFEST:manifest}=env
 if(!ns?.idFromName||env.ECV_IMAGE_POLICY||env.ECV_FILE_WORKSPACE!=='private-pilot-v1'||!assetId(target))return
 const synthetic=target===site&&env.ECV_MEDIA_TRANSFER==='synthetic-v1'&&assetId(epoch)&&assetId(manifest)
 if(!synthetic&&!personalGallery(env,target))return
 return ns.get(ns.idFromName('portfolio/v1/'+target))
}
