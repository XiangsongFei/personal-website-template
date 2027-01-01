// Plan by default. Only Mac may opt into the dedicated non-production test target.
import {randomUUID} from 'node:crypto';
import {eligible,inspect,target,methods as entries,versionOK} from './journal.mjs';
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
async function main(){
 const [mode='plan',role,id,...extra]=process.argv.slice(2)
 const root=join(homedir(),'.local','state','example-cv',target)
 const info={wrangler:version,production:'NOT_RUN',target,remote:'NOT_RUN',retry:false}
 if(mode==='plan'&&!id&&!extra.length){
  if(role)eligible(role)
  const roles=role?[role]:Object.keys(entries)
  console.log(JSON.stringify({...info,entries:roles.map(k=>inspect(root,k))}))
  return
 }
 if(mode==='status'&&role&&!id&&!extra.length){
  const result=inspect(root,role)
  console.log(JSON.stringify({...info,operation:'LOCAL_RECEIPT_CHECK',receipt:result}))
  if(result.result!=='VERIFIED')process.exitCode=2
  return
 }
 eligible(role)
 const local=mode==='--local'&&!id&&!extra.length
 if(!local&&(mode!=='--mac-remote-lab'||!versionOK(id)||extra.length||version!=='4.154.0'||
    process.env.ECV_BINDING_LAB!=='approved-isolated-only'||process.env.ECV_LAB_UNTRIED!==role))
   throw Error('PLAN_REQUIRED')
 const path=local?mkdtempSync(join(tmpdir(),'lab-local-')):root
 try{
  const receipt=await runOnce({root:path,id:local?randomUUID():id,role,remote:!local})
  console.log(JSON.stringify({...info,[local?'local':'remote']:receipt.result,receipt}))
  if(receipt.result!=='VERIFIED'||receipt.cleanup!=='CLOSED'||receipt.exit!==0)process.exitCode=2
 }finally{if(local)rmSync(path,{recursive:true})}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{await main()}catch(error){
  const code=error.code==='EEXIST'?'ALREADY_RESERVED':
    ['PREVIOUS_ATTEMPT_UNKNOWN','UNKNOWN_ENTRY','PLAN_REQUIRED','UNSAFE_JOURNAL'].includes(error.message)?error.message:'INSPECT_LEDGER'
  console.error(JSON.stringify({code,retry:false,production:'NOT_RUN'}))
  process.exitCode=2
 }
}
