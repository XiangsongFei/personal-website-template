// Offline only. Build a compatibility entrypoint from a clean pre-gallery
// Users dist. Never rewrite a live Wrangler config or call a remote API.
import {readFileSync,writeFileSync,mkdirSync,lstatSync,readdirSync} from 'node:fs'
import {dirname,join,resolve,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'

const check=(v,reason)=>{if(!v)throw Error(reason)}
const digest=b=>createHash('sha256').update(b).digest('hex')
const recovery={name:'USERS_RECOVERY_STATE',class_name:'RecoveryState'}
const grants={name:'ECV_GALLERY_STATE',class_name:'PortfolioGrants'}
const first={tag:'users-v1',new_sqlite_classes:['RecoveryState']}

// Only support the reviewed starting schema. Extra classes, different tags
// or mismatched deployed history require a new plan, never a replacement.
export function plan({name,durable_objects,migrations,tag,reader,origin,exports:declarations}){
 check(/^[a-z0-9-]{3,62}$/.test(name)&&/^[a-z0-9-]{3,62}$/.test(reader)&&
  typeof name==='string'&&typeof reader==='string'&&name!==reader,'SERVICE_NAMES')
 check(typeof origin==='string'&&/^https:\/\/(?:sites\.example-cv\.com\/[a-z0-9-]+|[a-z0-9-]+\.sites\.example-cv\.com)$/.test(origin),'SITE_ORIGIN')
 check(typeof tag==='string'&&/^[a-z0-9-]{1,60}$/.test(tag)&&tag!==first.tag,'MIGRATION_TAG')
 check(!declarations||equal(declarations,{}),'MIXED_DECLARATIONS')
 const second={tag,new_sqlite_classes:['PortfolioGrants']}
 const prior=equal(migrations,[first])&&equal(durable_objects,{bindings:[recovery]})
 check(prior||equal(migrations,[first,second])&&equal(durable_objects,{bindings:[recovery,grants]}),'BINDING_OR_HISTORY')
 const closed={name,durable_objects:{bindings:[recovery,grants]},migrations:[first,second],vars:{ECV_GALLERY_ACTIVE:'no'}}
 const read={binding:'SITE_READER',service:reader}
 return {fragmentOnly:true,remote:false,appendOnce:prior?[second]:[],closed,
  fallback:{...closed,main:'rollback.js',no_bundle:true},
  visitor:{services:[read,{binding:'SITE_MEDIA',service:name,entrypoint:'PortfolioRead'}],
   vars:{SITE_VISIBILITY:'self-publish-v1',SITE_MEDIA_ORIGIN:origin}},
  visitorOff:{services:[read],vars:{SITE_VISIBILITY:'self-publish-v1'}}}
}

// Neither class touches the consent DB. Preserve the class and named service
// identities even if an old visitor has not yet dropped its service binding.
const bridge=`import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers'
export {default,RecoveryState} from './index.js'
const closed=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store','CDN-Cache-Control':'no-store'}})
export class PortfolioGrants extends DurableObject{fetch(){return closed()}}
export class PortfolioRead extends WorkerEntrypoint{fetch(){return closed()}}
`
export function prepare(target,legacy,current,output){
 const delta=plan(target)
 const out=resolve(output)
 for(const dir of [legacy,current]){
  const rel=relative(resolve(dir),out)
  check(rel==='..'||rel.startsWith('..'+sep),'SEPARATE_OUTPUT_REQUIRED')
  const manifest=JSON.parse(readFileSync(join(dir,'server/wrangler.json'),'utf8'))
  check(manifest.main==='index.js'&&manifest.no_bundle===true&&manifest.name===target.name,'BUILD_TARGET')
 }
 const before=readFileSync(join(legacy,'server/index.js'),'utf8')
 const after=readFileSync(join(current,'server/index.js'),'utf8')
 check(before.includes('RecoveryState')&&!before.includes('PortfolioGrants')&&
  after.includes('PortfolioGrants')&&after.includes('PortfolioRead')&&after.includes('RecoveryState'),'BUILD_PAIR')
 return writeKit({legacy,current,out,bridge,delta,before,after})
}

// Shared offline packaging only. Each caller validates its own deployment
// history, exact build pair and inactive compatibility exports before use.
export function writeKit({legacy,current,out,bridge,delta,before,after}){
 const files=new Map()
 function add(key,b){
  const last=files.get(key)
  check(!last||last.equals(b),'STATIC_ASSET_COLLISION')
  files.set(key,b)
 }
 function include(root,prefix,filter){
  const folder=join(root,prefix)
  check(lstatSync(folder).isDirectory(),'INVALID_ROOT')
  for(const n of readdirSync(folder,{recursive:true}).sort()){
   const f=join(folder,n),s=lstatSync(f)
   check(!s.isSymbolicLink(),'LINK_NOT_ALLOWED')
   if(s.isDirectory())continue
   check(s.isFile(),'NOT_A_FILE')
   if(filter(n)&&!n.endsWith('.map'))add(join(prefix,n),readFileSync(f))
  }
 }
 include(legacy,'server',n=>n.endsWith('.js'))
 include(legacy,'client',n=>n.startsWith('_next/static/')||['_headers','vinext-client-entry-manifest.json'].includes(n))
 include(current,'client/_next/static',()=>true)
 add('server/rollback.js',Buffer.from(bridge))
 add('bindings.fragments.json',Buffer.from(JSON.stringify(delta,null,2)+'\n'))
 mkdirSync(out,{mode:0o700})
 const sums=[]
 for(const [key,b]of files){
  const file=join(out,key)
  mkdirSync(dirname(file),{recursive:true,mode:0o700})
  writeFileSync(file,b,{flag:'wx',mode:0o600})
  sums.push(digest(b)+'  '+key)
 }
 writeFileSync(join(out,'SHA256SUMS'),sums.join('\n')+'\n',{flag:'wx',mode:0o600})
 return {files:files.size,old:digest(before),current:digest(after),remote:false}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [path,legacy,current,out]=process.argv.slice(2)
 check(process.argv.length===3||process.argv.length===6,'EXPECTED_PROJECTION_OR_PROJECTION_AND_TWO_BUILDS_AND_OUTPUT')
 const target=JSON.parse(readFileSync(path,'utf8'))
 console.log(JSON.stringify(out?prepare(target,legacy,current,out):plan(target),null,2))
}
