// Explicitly human-run, isolated transport smoke test; never a deployment,
// production authorization or product/browser acceptance receipt.
import {createHash,randomUUID} from 'node:crypto';
import {open,mkdir,readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {inspect} from './company-translation-preflight.mjs';
import {responsesProvider} from '../lib/ai/provider.ts';
import {maxInputTokens,maxOutputTokens} from '../lib/ai/contract.ts';
import {eligibleText} from '../lib/company/translation-fields.ts';
import {consistent,translationTransport} from '../lib/company/translation-policy.mjs';
import {matchId} from '../lib/company/model.ts';

const source='虚构花园有 2 条步道。';
const input={mode:'translate',section:'introduction',source:'zh',target:'en',text:source,limit:1800};
const hash=s=>createHash('sha256').update(s).digest('hex');
const exact=(o,keys)=>o&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const boundary={scope:'isolated-translation-transport',activation:false,metadataAuthority:'operator-attested-only',billing:'estimate-not-settlement'};
const denied=code=>({...boundary,code});
export function gate(manifest){
 const {metadata:m,allocation:a}=manifest??{};
 if(!exact(manifest,['metadata','allocation'])||inspect(m).code!=='METADATA_MATCH_ONLY'||
    m.requested!==1||m.used!==0||m.translation.cap!==1)return denied('SINGLE_USE_TICKET_REQUIRED');
 if(!exact(a,['purpose','id','ticket','model','expires','dedicated','humanApproval','isolated','priceId','inputNanoUSDPerToken','outputNanoUSDPerToken','maxNanoUSD'])||
    a.purpose!=='company-translation-isolated-smoke-v1'||!matchId(a.id)||a.id===a.ticket||
    a.ticket!==m.approval.ticket||[m.lease.owner,m.lease.org,m.lease.receipt,m.lease.approval,m.trial.simulatedReviewer.id,m.trial.simulatedReviewer.appointment].includes(a.id)||
    a.model!==m.translation.model||a.dedicated!==true||a.humanApproval!==true||a.isolated!==true||
    !Number.isSafeInteger(a.expires)||a.expires<=Date.now()||a.expires>m.translation.until||
    typeof a.priceId!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(a.priceId)||
    ![a.inputNanoUSDPerToken,a.outputNanoUSDPerToken,a.maxNanoUSD].every(n=>Number.isSafeInteger(n)&&n>0))return denied('ALLOCATION_REQUIRED');
 const maximum=maxInputTokens*a.inputNanoUSDPerToken+maxOutputTokens*a.outputNanoUSDPerToken;
 if(!Number.isSafeInteger(maximum)||maximum>a.maxNanoUSD)return denied('BUDGET');
 return {...denied('READY_FOR_HUMAN'),maximum};
}
export async function execute(manifest,key,dir,transport){
 const check=gate(manifest);
 if(check.code!=='READY_FOR_HUMAN')return check;
 if(typeof key!=='string'||key.length<16||key.length>512||/\s/.test(key))return denied('NO_DEDICATED_KEY');
 await mkdir(dir,{recursive:true,mode:0o700});
 const path=join(dir,hash(manifest.allocation.ticket)+'.json');
 let file;
 try{file=await open(path,'wx',0o600);}catch(e){if(e.code==='EEXIST')return denied('FROZEN_ALREADY_ATTEMPTED');throw e;}
 const request=randomUUID(),start=Date.now();
 const write=async value=>{await file.truncate(0);await file.write(JSON.stringify(value)+'\n',0,'utf8');await file.sync();};
 const receipt={...boundary,request,at:new Date(start).toISOString(),reservedNanoUSD:check.maximum};
 try{
  // Reservation is durable before any dispatch. Crash leaves this ticket frozen.
  await write({...receipt,code:'PENDING_OR_UNKNOWN'});
  if(gate(manifest).code!=='READY_FOR_HUMAN')return denied('EXPIRED_FROZEN');
  let called=false;
  const send=async(url,init)=>{
   if(called||url!=='https://api.openai.com/v1/responses')throw Error('NO_RETRY');
   called=true;
   return transport(url,{...init,redirect:'error'});
  };
  const result=await responsesProvider({model:manifest.allocation.model,apiKey:key,requireDefaultTier:true,transport:translationTransport(send,request)})(input);
  // Only the fixed fictional sentence may appear literally in a human receipt.
  // A deliberately narrow ASCII vocabulary/grammar blocks arbitrary metadata,
  // contact details, control codes and unrelated text. Other valid phrasings
  // require manual review but are never displayed.
  const safeSuggestion=result.state==='ready'&&
    /^(?:The|A) (?:fictional|imaginary|fictitious) garden (?:has|features|contains) 2 (?:paths|footpaths|walkways|trails|walking paths|walking trails)\.?$/i.test(result.data.suggestion)&&
    !/[\r\n\x00-\x1f\x7f-\uffff]/.test(result.data.suggestion)&&!result.data.suggestion.includes(key);
  const ready=safeSuggestion&&result.state==='ready'&&eligibleText(result.data.suggestion,'introduction')&&
    consistent(input,result.data.suggestion)&&result.usage.input>0&&result.usage.output>0;
  const out={...receipt,durationMs:Date.now()-start,code:ready?'RESPONSE_VALIDATED':result.state==='ready'?'OUTPUT_INVALID':result.state,
   ...(result.state==='ready'?{inputTokens:result.usage.input,outputTokens:result.usage.output,
     estimatedNanoUSD:result.usage.input*manifest.allocation.inputNanoUSDPerToken+result.usage.output*manifest.allocation.outputNanoUSDPerToken}:{}),
   ...(ready?{serviceTier:'default',suggestion:result.data.suggestion,suggestionDigest:hash(result.data.suggestion)}:{})};
  await write(out);return out;
 }catch{return {...receipt,code:'PENDING_OR_UNKNOWN'};}
 finally{await file.close();}
}
if(import.meta.main){
 let out=denied('INPUT_REQUIRED');
 try{
  const [path,action]=process.argv.slice(2);
  if(!path||!['--check','--human-run'].includes(action))throw Error('INPUT');
  const raw=await readFile(path);
  if(raw.length>32768)throw Error('INPUT');
  const manifest=JSON.parse(raw.toString());
  out=gate(manifest);
  if(out.code==='READY_FOR_HUMAN'&&action==='--human-run'){
   if(!process.stdout.isTTY||!process.stderr.isTTY)throw Error('HUMAN_TERMINAL');
   let n=0;const buffers=[];
   for await(const chunk of process.stdin){n+=chunk.length;if(n>514)throw Error('INPUT');buffers.push(chunk);}
   const key=Buffer.concat(buffers).toString().trim();
   out=await execute(manifest,key,join(homedir(),'.example-cv-isolated-translation-receipts'),fetch);
  }
 }catch{out=denied('REJECTED_OR_FROZEN');}
 console.log(JSON.stringify(out));process.exitCode=['READY_FOR_HUMAN','RESPONSE_VALIDATED'].includes(out.code)?0:2;
}
