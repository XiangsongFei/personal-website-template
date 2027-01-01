// Offline only. Real lab attempts remain unknown. No remote execution path.
import {randomUUID} from 'node:crypto';
import {eligible,inspect,target,methods as entries} from './journal.mjs';
import {runOnce} from './supervisor.mjs';
import {homedir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const version=createRequire(import.meta.url)('wrangler/package.json').version;
export function configuration(){
 return {name:'ecv-disconnected-client',compatibility_date:'2026-08-15',workers_dev:false,preview_urls:false,
  services:Object.keys(entries).map(entrypoint=>({binding:entrypoint,entrypoint,service:target,remote:true}))};
}
export async function check(bindings,id){
 const checked=[];
 for(const [entrypoint,method] of Object.entries(entries)){
  const challenge=randomUUID();
  const result=await bindings[entrypoint][method](challenge);
  if(result?.protocol!=='exhibit-probe-v1'||result.role!==entrypoint||result.version!==id||result.challenge!==challenge)
   throw Error('RESPONSE_MISMATCH');
  checked.push(entrypoint);
 }
 return checked;
}
export function switchPlan(r){
 const required=['controlOutsideRestore','writerFenced','legacyRouteClosed','noCache','primaryAndWitnessAgree','stopBound'];
 if(!required.every(k=>r?.[k]===true)||r?.version!==9||!Number.isSafeInteger(r.seq)||!Number.isSafeInteger(r.minimum)||
    r.minimum<1||r.seq<r.minimum||!['live','held'].includes(r.state))return 'HOLD';
 if(r.state==='held')return 'CLOSED_RECHECK';
 return ['zh','en'].every(k=>r[k]?.status===200&&r[k].sameText===true&&r[k].fictional===true)
   ?'MAC_REVIEW_ONLY':'HOLD';
}
function history(root,role){
 if(role==='Commissioning'||role==='Recovery')return {target,role,result:'UNKNOWN',reason:'PRIOR_RUN',retry:false}
 return inspect(root,role)
}
async function main(){
 const [mode='plan',role,...other]=process.argv.slice(2)
 const root=join(homedir(),'.local','state','example-cv',target)
 const info={wrangler:version,production:'NOT_RUN',target,remote:'NOT_RUN',remoteEnabled:false,retry:false}
 if(mode==='diagnose'||mode==='timing'||mode==='verify'){
  if(role||other.length)throw Error('NO_ARGUMENTS_ALLOWED')
  const {diagnose}=await import('./diagnose.mjs')
  const report=await diagnose(mode)
  console.log(JSON.stringify(report))
  if(!report.matched)process.exitCode=2
  return
 }
 if(mode==='plan'&&!other.length){
  if(role&&!Object.hasOwn(entries,role))throw Error('UNKNOWN_ENTRY')
  console.log(JSON.stringify({...info,entries:(role?[role]:Object.keys(entries)).map(k=>history(root,k))}))
  return
 }
 if(mode==='status'&&role&&!other.length){
  const result=history(root,role)
  console.log(JSON.stringify({...info,operation:'LOCAL_RECEIPT_CHECK',receipt:result}))
  if(result.result!=='VERIFIED')process.exitCode=2
  return
 }
 if(mode!=='--local'||other.length)throw Error('REMOTE_DISABLED')
 eligible(role)
 const path=mkdtempSync(join(tmpdir(),'lab-local-'))
 try{
  const receipt=await runOnce({root:path,id:randomUUID(),role})
  console.log(JSON.stringify({...info,local:receipt.result,receipt}))
  if(receipt.result!=='VERIFIED'||receipt.cleanup!=='CLOSED'||receipt.exit!==0)process.exitCode=2
 }finally{rmSync(path,{recursive:true})}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{await main()}catch(error){
  const code=error.code==='EEXIST'?'ALREADY_RESERVED':
    ['PREVIOUS_ATTEMPT_UNKNOWN','UNKNOWN_ENTRY','REMOTE_DISABLED','NO_ARGUMENTS_ALLOWED','UNSAFE_JOURNAL'].includes(error.message)?error.message:'INSPECT_LEDGER'
  console.error(JSON.stringify({code,retry:false,production:'NOT_RUN'}))
  process.exitCode=2
 }
}
