// Local plans only. No deployment, no credential access, no data-plane operations.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {assetId} from '../../lib/assets/contract.ts'
import {galleryOrigin} from '../../lib/assets/gallery-pilots.mjs'

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function requireValue(ok){if(!ok)throw Error('UNVERIFIED_SYNTHETIC_LEASE')}
export function renewalPlan({current,approval},now=Date.now()){
 const {ECV_MEDIA_TRANSFER:mode,ECV_MEDIA_PILOT_SITE:site,ECV_GALLERY_EPOCH:epoch,
  ECV_GALLERY_MANIFEST:manifest,ECV_GALLERY_ACTIVE:active,ECV_GALLERY_END:end,ECV_GALLERY_ORIGIN:origin}=current
 requireValue(mode==='synthetic-v1'&&[site,epoch,manifest].every(assetId)&&galleryOrigin(origin))
 const old=Number(end)
 requireValue(Number.isSafeInteger(old)&&old>0&&['yes','no'].includes(active))
 const target=digest({site,epoch,manifest,origin,old})
 const status={target,remote:false,active:active==='yes'&&old>now,expiresAt:old,remainingMs:Math.max(0,old-now),
  stop:{ECV_GALLERY_ACTIVE:'no'}}
 if(!approval)return status
 const {expiresAt}=approval
 requireValue(status.active&&approval.target===target&&approval.syntheticOnly===true&&
  approval.reviewedAt<=now&&Number.isSafeInteger(approval.reviewedAt)&&now-approval.reviewedAt<=86400000&&
  approval.currentReceiptVerified===true&&approval.pauseAndRevocationVerified===true&&
  Number.isSafeInteger(expiresAt)&&expiresAt>old&&expiresAt<=now+366*86400000)
 return {...status,delta:{ECV_GALLERY_END:String(expiresAt)}}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const config=JSON.parse(readFileSync(process.argv[2],'utf8'))
 console.log(JSON.stringify(renewalPlan(config),null,2))
}
