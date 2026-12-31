// Compatibility artifact, not a deploy script. Keep the post-migration name,
// namespace, durable data and class history. No method can read test drafts.
import {readFileSync}from'node:fs'
import {join,resolve,relative,sep}from'node:path'
import {writeKit}from'../host/gallery-rollback.mjs'
import {migration}from'./native.mjs'
const [projection,legacy,current,output]=process.argv.slice(2)
if(!output||process.argv.length!==6)throw Error('EXPECTED_PROJECTION_PRIOR_CURRENT_NEW_DIRECTORY')
const target=JSON.parse(readFileSync(projection,'utf8'))
const {addBindings,appendMigrations}=migration(target)
const out=resolve(output)
for(const dir of [legacy,current]){
 const rel=relative(resolve(dir),out)
 if(!rel.startsWith('..'+sep))throw Error('SEPARATE_OUTPUT_REQUIRED')
 const file=JSON.parse(readFileSync(join(dir,'server/wrangler.json'),'utf8'))
 if(file.main!=='index.js'||!file.no_bundle||file.name!==target.name)throw Error('BUILD_TARGET')
}
const before=readFileSync(join(legacy,'server/index.js'),'utf8')
const after=readFileSync(join(current,'server/index.js'),'utf8')
const cls='EnterpriseMaterialTrial'
if(before.includes(cls)||!after.includes(cls)||!before.includes('RecoveryState')||!after.includes('RecoveryState'))throw Error('BUILD_PAIR')
const gallery=before.includes('PortfolioGrants')&&before.includes('PortfolioRead')
if(target.durable_objects.bindings.some(x=>x.class_name==='PortfolioGrants')&&!gallery)throw Error('PREVIOUS_GALLERY_REQUIRED')
const bridge=`import {DurableObject} from 'cloudflare:workers'
export {default,RecoveryState${gallery?',PortfolioGrants,PortfolioRead':''}} from './index.js'
export class EnterpriseMaterialTrial extends DurableObject{
 run(){return {status:404,body:{unavailable:true}}}
}
`
const delta={fragmentOnly:true,remote:false,name:target.name,main:'rollback.js',no_bundle:true,
 vars:{ECV_REVIEW_MODE:'off'},durable_objects:{bindings:[...target.durable_objects.bindings,...addBindings]},
 migrations:[...target.migrations,...appendMigrations]}
console.log(JSON.stringify(writeKit({legacy,current,out,bridge,delta,before,after})))
