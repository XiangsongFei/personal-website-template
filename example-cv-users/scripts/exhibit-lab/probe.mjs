// Plan by default. Only Mac may opt into the dedicated non-production test target.
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const target='ecv-private-binding-lab';
const entries={Commissioning:'inspect',Recovery:'run',Withdrawal:'stop',MediaWindow:'run',MediaOwner:'run'};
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
 const [mode='plan',id,...extra]=process.argv.slice(2);
 const info={wrangler:version,production:'NOT_RUN',target};
 if(mode==='plan'&&!id){console.log(JSON.stringify({...info,remote:'NOT_RUN',configuration:configuration()}));return}
 if(mode!=='--mac-remote-lab'||process.env.ECV_BINDING_LAB!=='approved-isolated-only'||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id??'')||extra.length)throw Error('LOCAL_PLAN_REQUIRED');
 const {getPlatformProxy}=await import('wrangler');
 const dir=mkdtempSync(join(tmpdir(),'exhibit-probe-'));
 let stage='configuration';
 try{
  const configPath=join(dir,'wrangler.json');
  writeFileSync(configPath,JSON.stringify(configuration()),{flag:'wx',mode:0o600});
  stage='remote_proxy';
  const proxy=await getPlatformProxy({configPath,envFiles:[],persist:false,remoteBindings:true});
  let checked;
  try{
   stage='named_rpc';
   checked=await check(proxy.env,id);
  }finally{await proxy.dispose()}
  console.log(JSON.stringify({...info,remote:'PASS',checked,at:new Date().toISOString(),
   versionDigest:createHash('sha256').update(id).digest('hex')}));
 }catch(error){
  console.error(JSON.stringify({...info,remote:'FAIL',stage,code:error.message==='RESPONSE_MISMATCH'?'VERSION_OR_ROLE':'TRANSPORT_OR_BINDING'}));
  process.exitCode=1;
 }finally{rmSync(dir,{recursive:true})}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)await main();
