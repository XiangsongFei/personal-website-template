import {assetId} from './contract.ts'

// This exception is for a single, previously revoked synthetic project. The
// operator attests the exact existing publication, not a caller's draft.
export function approvedReissue(env,state,q,now=Date.now()){
 if(env.ECV_MEDIA_TRANSFER!=='synthetic-v1'||env.ECV_GALLERY_ACTIVE!=='yes'||
  !env.ECV_GALLERY_REISSUE||env.ECV_MEDIA_PILOT_SITE!==q.site||
  !Number.isSafeInteger(Number(env.ECV_GALLERY_END))||now>=Number(env.ECV_GALLERY_END))return
 let permit
 try{permit=JSON.parse(env.ECV_GALLERY_REISSUE)}catch{return}
 if(!permit||permit.revokedSyntheticOnly!==true||!assetId(permit.approval)||
   state.completedReissue===permit.approval||!Number.isSafeInteger(permit.expiresAt)||now>=permit.expiresAt||
   permit.site!==q.site||!assetId(permit.site)||permit.origin!==env.ECV_GALLERY_ORIGIN||
   !assetId(permit.epoch)||permit.epoch!==state.epoch||permit.epoch!==env.ECV_GALLERY_EPOCH||
   !assetId(permit.manifest)||permit.manifest!==state.manifest||permit.manifest!==env.ECV_GALLERY_MANIFEST||
   !assetId(permit.snapshot)||permit.snapshot!==state.snapshot||
   !Number.isSafeInteger(permit.version)||permit.version<1||permit.version!==state.version||
   !assetId(permit.project)||q.slot!=='project:'+permit.project||
   !assetId(permit.asset)||permit.asset!==q.current||state.live[q.slot]||
   !/^[a-f0-9]{64}$/.test(permit.sha256)||state.assets[q.current]?.sha256!==permit.sha256||
   state.assets[q.current]?.kind!=='image')return
 return permit.approval
}

// Run only inside the owner's existing serialized DO transaction. Reading
// status never publishes. The second explicit action must reference a consent
// issued under this approval, not an earlier grant from the same owner.
export function reissuePhoto(env,state,q,result,uuid){
 const approval=approvedReissue(env,state,q)
 const grant=state.grants[q.slot]
 const eligible=approval&&grant?.asset===q.current&&assetId(grant.consent)
 if(q.reissue!==undefined){
  if(!eligible||!assetId(q.reissue)||q.decision!==true||
    grant.approval!==approval||grant.renewal!==q.reissue)throw Error('REISSUE_UNAVAILABLE')
  state.live[q.slot]={asset:q.current,handle:uuid(),version:state.version}
  state.completedReissue=approval
  delete grant.renewal
  return {...result,visible:q.current}
 }
 if(!eligible)return result
 if(q.decision===true&&grant.approval!==approval){
  grant.approval=approval
  grant.renewal=uuid()
 }
 if(grant.approval===approval&&assetId(grant.renewal))return {...result,reissue:grant.renewal}
 return result
}
