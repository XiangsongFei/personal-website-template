import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash}from'node:crypto'
import {execFileSync}from'node:child_process'
import {contactPreflight,contactRelease}from'../contact/release.mjs'
const sha=x=>createHash('sha256').update(x).digest('hex')
function requireThat(ok,error){if(!ok)throw Error(error)}
export function sqlPlan(direction,variant,change=false){
 const body=(change?contactRelease:contactPreflight)(direction,variant)
 return ['BEGIN'+(change?'':' READ ONLY')+';',`SET LOCAL ecv.contact_release='confirmed-email-v1-${direction}';`,body,change?'COMMIT;':'ROLLBACK;'].join('\n')+'\n'
}
// Keep manifests private. Only aggregate counts may leave the operator host.
export const inventory=`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT json_build_object('captured',transaction_timestamp(),'version',current_setting('server_version_num'),
 'pending',count(*) FILTER(WHERE ready_at IS NULL),
 'files',coalesce(json_agg(json_build_object(
 'ref',encode(sha256(convert_to(id::text||':'||object_version::text||':'||native_version::text,'UTF8')),'hex'),
 'sha',digest,'size',size,'kind',kind) ORDER BY id) FILTER(WHERE ready_at IS NOT NULL),'[]'::json))
FROM cv_v41_files.assets;
ROLLBACK;\n`
export function coverage(current,point){
 const table=list=>{
  requireThat(Array.isArray(list),'MANIFEST')
  const out=new Map()
  for(const f of list){
   requireThat(/^[0-9a-f]{64}$/.test(f.ref)&&/^[0-9a-f]{64}$/.test(f.sha)&&!out.has(f.ref)&&Number.isSafeInteger(f.size)&&f.size>0,'FILE_RECORD')
   out.set(f.ref,f)
  }
  return out
 }
 const live=table(current.files),copy=table(point.files)
 let bytes=0,missing=0,mismatch=0,old=0
 for(const [ref,f]of live){
  bytes+=f.size
  const b=copy.get(ref)
  if(!b)missing++
  else if(f.sha!==b.sha||f.size!==b.size||f.kind!==b.kind)mismatch++
 }
 for(const ref of copy.keys())if(!live.has(ref))old++
 const ready=current.pending===0&&point.pending===0&&current.version==='170012'&&point.version===current.version&&
  live.size===copy.size&&!missing&&!mismatch&&!old
 return {files:live.size,copy:copy.size,bytes,missing,mismatch,old,pending:current.pending,inventoryMatch:ready,
  restored:ready&&point.decrypted===true&&point.objectReadback===true&&point.reconciledRevocations===true}
}
export function capacities(users,rateNanoPerGiBMonth){
 requireThat(Number.isSafeInteger(users)&&users>0&&users<=1000000,'USERS')
 const bytes=users*64*819200
 return {users,filesPerUser:64,upperBytesForPng:bytes,
  upperStorageOnlyUsd:Number.isSafeInteger(rateNanoPerGiBMonth)&&rateNanoPerGiBMonth>=0?
    bytes/(2**30)*rateNanoPerGiBMonth/1e9:null,requestsAndCompute:null}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [command='plan',file,action='preflight',confirmation]=process.argv.slice(2)
 const read=f=>JSON.parse(readFileSync(f,'utf8'))
 if(command==='plan')console.log(JSON.stringify({offline:true,writes:false,tools:['inventory','coverage','capacity','contact','receipt']}))
 else if(command==='inventory')process.stdout.write(inventory)
 else if(command==='coverage'){
  const report=coverage(read(file),read(action))
  console.log(JSON.stringify(report))
  if(!report.restored)process.exitCode=2
 }else if(command==='capacity')console.log(JSON.stringify(capacities(Number(file),action==='preflight'?null:Number(action))))
 else if(command==='contact'){
  const cfg=read(file)
  requireThat(['preflight','emit'].includes(action),'ACTION')
  const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  const sql=sqlPlan(cfg.direction,cfg.variant,true)
  const digest=sha(sql)
  if(action==='emit'){
   requireThat(confirmation===cfg.target+'@'+cfg.direction&&cfg.target&&cfg.approvedHead===head&&cfg.sha===digest&&
    cfg.approval&&cfg.quiescent===true&&cfg.rollbackTested===true&&cfg.restorePoint&&cfg.sessionVerified===true&&
    !execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'APPROVAL_REQUIRED')
   writeFileSync(cfg.output,sql,{mode:0o600,flag:'wx'})
   console.log(JSON.stringify({head,digest,executed:false}))
  }else process.stdout.write('-- reviewed commit '+head+' change digest '+digest+'\n'+sqlPlan(cfg.direction,cfg.variant))
 }else if(command==='receipt'){
  const x=read(file)
  requireThat(/^V[1-9][0-9]*$/.test(x.version)&&[x.commit,x.tree].every(v=>/^[a-f0-9]{40}$/.test(v))&&
   execFileSync('git',['rev-parse',x.commit+'^{tree}'],{encoding:'utf8'}).trim()===x.tree&&Number.isFinite(Date.parse(x.observedAt))&&
   Number.isFinite(x.percent)&&x.percent>=0&&x.percent<=100&&/^V[1-9][0-9]*$/.test(x.rollback),'RECEIPT')
  console.log(JSON.stringify({version:x.version,commit:x.commit,tree:x.tree,observedAt:x.observedAt,percent:x.percent,rollback:x.rollback,
    imageReadback:x.imageReadback===true,modelEnabled:x.modelEnabled===true,reportedOnly:true}))
 }else throw Error('COMMAND')
}
