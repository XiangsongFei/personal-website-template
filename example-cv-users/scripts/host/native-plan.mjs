// Generate a configuration delta. Do not replace the full live configuration.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash}from'node:crypto'
import {execFileSync} from 'node:child_process'
import {assetId} from '../../lib/assets/contract.ts'
const [folder,target,mode='plan',confirm]=process.argv.slice(2)
const read=name=>JSON.parse(readFileSync(name,'utf8'))
const {objects,...vars}=read(join(folder,'prepared.json'))
const cfg=read(target)
const {site,origin,users,bucket,expiresAt,migration}=cfg
const check=v=>{if(!v)throw Error('NATIVE_PLAN_INVALID')}
const digest=b=>createHash('sha256').update(b).digest('hex')
check(assetId(site)&&assetId(vars.ECV_GALLERY_EPOCH)&&assetId(vars.ECV_GALLERY_MANIFEST)&&
 /^[a-z0-9-]{3,63}$/.test(bucket)&&/^[a-z0-9-]{3,62}$/.test(users)&&Number.isSafeInteger(expiresAt)&&
 /^https:\/\/(?:sites\.example-cv\.com\/[a-z0-9-]+|[a-z0-9-]+\.sites\.example-cv\.com)$/.test(origin)&&
 /^[a-z0-9-]{1,60}$/.test(migration))
const expected=JSON.parse(vars.ECV_GALLERY_PINS)
const names=expected.flatMap(p=>[p.thumb,...(p.kind==='image'?[p.detail]:[])])
check(names.length===21&&objects.length===21&&new Set(names).size===21)
for(const [i,o] of objects.entries()){
 check(o.hash===names[i]&&/^[0-9a-f]{64}$/.test(o.hash)&&o.path==='ecv-synthetic-v1/'+vars.ECV_GALLERY_MANIFEST+'/'+o.hash+'.webp')
 const b=readFileSync(join(folder,o.hash+'.webp'))
 check(b.length===o.size&&digest(b)===o.hash&&b.toString('ascii',8,12)==='WEBP')
}
const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const delta={
 users:{vars:{...vars,ECV_GALLERY_ORIGIN:origin,ECV_GALLERY_ACTIVE:'no',ECV_GALLERY_END:String(expiresAt),
  ECV_MEDIA_TRANSFER:'synthetic-v1',ECV_MEDIA_PILOT_SITE:site,
  ...(cfg.previous?{ECV_GALLERY_PREVIOUS:cfg.previous}:{})},
  durable_objects:{bindings:[{name:'ECV_GALLERY_STATE',class_name:'PortfolioGrants'}]},
  migrations:[{tag:migration,new_sqlite_classes:['PortfolioGrants']}]},
 visitor:{vars:{SITE_MEDIA_ORIGIN:origin},services:[{binding:'SITE_MEDIA',service:users,entrypoint:'PortfolioRead'}]}}
const proof=digest(JSON.stringify({delta,head,bucket}))
if(mode==='plan'){
 console.log(JSON.stringify({head,proof,delta,objects:objects.length,bytes:objects.reduce((v,x)=>v+x.size,0),remote:false},null,2))
}else if(mode==='stage'){
 check(confirm===site+'@'+head&&cfg.approval&&cfg.rollback&&cfg.verifiedProof===proof&&
  cfg.existingBucketConfirmed===true&&cfg.withinExistingAllowance===true&&expiresAt>Date.now()&&
  cfg.account===process.env.CLOUDFLARE_ACCOUNT_ID&&/^[a-f0-9]{32}$/i.test(cfg.account)&&
  !execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim())
 // Content addressed, immutable, idempotent. Use only the unactivated approved prefix.
 for(const o of objects){
  execFileSync(process.execPath,[resolve('node_modules/wrangler/bin/wrangler.js'),'r2','object','put',
   bucket+'/'+o.path,'--remote','--file',resolve(folder,o.hash+'.webp'),'--content-type','image/webp','--cache-control','private, no-store'],
   {env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:'pipe'})
 }
 writeFileSync(join(folder,'stage-'+proof+'.json'),JSON.stringify({head,proof,objects:objects.length,at:new Date().toISOString(),activated:false}),{flag:'wx',mode:0o600})
}else throw Error('PLAN_OR_STAGE_ONLY')
