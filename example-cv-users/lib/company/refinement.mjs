// Restricted separately approved fictional-copy pilot, never a translation
// grant and never a saved draft mutation. Shared text credential is routing only.
import {createHash} from 'node:crypto';
import {configuredTrial} from '../recruitment-review/trial.mjs';
import {routeName} from '../ai/purpose-routes.mjs';
import {matchId} from './model.ts';
import {responsesProvider} from '../ai/provider.ts';
import {parseAiCommand,selectedAiInput,maxInputTokens,maxOutputTokens} from '../ai/contract.ts';
import {eligibleText} from './translation-fields.ts';
import {consistent} from './translation-policy.mjs';

import {copySamples} from "./refinement-samples.ts";
const permitted={zh:/^(?:这座)?虚构花园(?:有|设有|拥有) ?2 ?条(?:步道|步行道)。$/,en:/^(?:The|A) fictional garden (?:has|features|contains) 2 (?:paths|walking paths|walkways)\.$/};
const dig=x=>createHash('sha256').update(x).digest('hex');
const exact=(v,keys)=>v&&typeof v==='object'&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const refinementAction=a=>a==='suggestRefinement'||a==='checkRefinement';

export function refinementPlan(env,plan,actor){
 if(!plan?.virtual||actor!==plan.owner||env.ECV_AI_PURPOSE_ROUTES===undefined||
    typeof env.ECV_COMPANY_REFINEMENT_APPROVAL!=='string'||env.ECV_COMPANY_REFINEMENT_APPROVAL.length>2048)return;
 let p;try{p=JSON.parse(env.ECV_COMPANY_REFINEMENT_APPROVAL);}catch{return;}
 const trial=configuredTrial(env),now=Date.now();
 if(!exact(p,['purpose','credentialPurpose','ticket','approval','actor','org','epoch','model','issuedAt','until','state','cap','priceId','inputNanoUSDPerToken','outputNanoUSDPerToken','maxNanoUSD'])||
    p.purpose!=='company-refinement-v1'||p.credentialPurpose!=='text-v1'||p.state!=='active'||p.actor!==actor||
    p.org!==plan.org||p.approval!==plan.approval||p.epoch!==plan.epoch||p.cap!==1||p.model!=='gpt-6.2-sol'||
    !matchId(p.ticket)||[actor,plan.org,plan.approval,plan.receipt].includes(p.ticket)||
    !trial?.simulatedReviewer||trial.mode!=='simulated'||trial.owner!==actor||trial.org!==p.org||
    [trial.hr,trial.simulatedReviewer.id,trial.simulatedReviewer.appointment].includes(p.ticket)||
    !Number.isSafeInteger(p.issuedAt)||p.issuedAt<plan.issuedAt||p.issuedAt>now||
    !Number.isSafeInteger(p.until)||p.until<=now||p.until<=p.issuedAt||
    p.until>Math.min(plan.validUntil,trial.until,trial.simulatedReviewer.expiresAt)||
    typeof p.priceId!=='string'||!/^[a-zA-Z0-9._-]{1,80}$/.test(p.priceId)||
    ![p.inputNanoUSDPerToken,p.outputNanoUSDPerToken,p.maxNanoUSD].every(v=>Number.isSafeInteger(v)&&v>0)||
    !routeName(env,'copy',p.ticket))return;
 const held=p.inputNanoUSDPerToken*maxInputTokens+p.outputNanoUSDPerToken*maxOutputTokens;
 if(!Number.isSafeInteger(held)||held>p.maxNanoUSD)return;
 return {...p,held};
}

function ensureLedger(sql){sql(`CREATE TABLE IF NOT EXISTS company_refinements(request TEXT PRIMARY KEY,ticket TEXT UNIQUE,fingerprint TEXT UNIQUE,status TEXT,answer TEXT,created INTEGER,held INTEGER,input_tokens INTEGER,output_tokens INTEGER)`);}
export function refinementUsage(sql,p){
 ensureLedger(sql);
 const row=sql('SELECT status,held,input_tokens,output_tokens FROM company_refinements WHERE ticket=?',p.ticket)[0];
 return {used:row?1:0,cap:1,...(row?{status:row.status,heldNanoUSD:row.held,inputTokens:row.input_tokens,outputTokens:row.output_tokens}:{})};
}

export async function refineCompany(env,plan,actor,cmd,sql,state,canEdit){
 const p=refinementPlan(env,plan,actor);
 if(!p||!canEdit()||cmd.org!==plan.org)return {status:403};
 if(!exact(cmd,['op','org','action','request','expected','epoch','lang','confirm','sourceDigest',...(cmd.page!==undefined?['page']:[]),...(cmd.action==='checkRefinement'?['suggestionDigest']:[])])||
    cmd.op!=='companySite'||!refinementAction(cmd.action)||!matchId(cmd.request)||cmd.confirm!==true||
    !Object.hasOwn(copySamples,cmd.lang)||cmd.epoch!==p.epoch)return {status:400};
 const s=state(),source=s.draft[cmd.lang].introduction;
 if(s.version!==cmd.expected||s.epoch!==p.epoch||source!==copySamples[cmd.lang]||dig(source)!==cmd.sourceDigest)return {status:409};
 const fingerprint=dig(JSON.stringify([p.ticket,p.org,p.actor,p.epoch,s.version,cmd.lang,cmd.sourceDigest]));
 ensureLedger(sql);
 const row=sql('SELECT * FROM company_refinements WHERE ticket=? OR request=?',p.ticket,cmd.request)[0];
 if(cmd.action==='checkRefinement')return row?.status==='ready'&&row.request===cmd.request&&row.fingerprint===fingerprint&&row.answer===cmd.suggestionDigest?{status:200,body:{verified:cmd.request}}:{status:409};
 if(row)return {status:409};
 // A reservation remains permanent for this ticket even after transport loss.
 const command=parseAiCommand({requestId:cmd.request,section:'introduction',binding:null,mode:'refine',source:cmd.lang,target:cmd.lang,text:source});
 if(!command)return {status:400};
 const input=selectedAiInput(command),name=routeName(env,'copy',p.ticket);
 if(!name)return {status:403};
 sql("INSERT INTO company_refinements VALUES (?,?,?,'pending',NULL,?,?,NULL,NULL)",cmd.request,p.ticket,fingerprint,Date.now(),p.held);
 const result=await responsesProvider({model:p.model,apiKey:env[name],requireDefaultTier:true,
   transport:(url,init)=>{
    const body=JSON.parse(init.body);
    body.instructions+=' Refine only the exact fictional company sample in the same language. Preserve every fact and number; do not add names, claims or private data.';
    return fetch(url,{...init,body:JSON.stringify(body),headers:{...init.headers,'X-Client-Request-Id':cmd.request}});
   }})(input);
 const ready=result.state==='ready'&&eligibleText(result.data.suggestion,'introduction')&&
    permitted[cmd.lang].test(result.data.suggestion)&&consistent(input,result.data.suggestion)&&
    result.usage.input>0&&result.usage.output>0;
 sql('UPDATE company_refinements SET status=?,answer=?,input_tokens=?,output_tokens=? WHERE request=?',
  ready?'ready':result.state==='ready'?'invalid':result.state,ready?dig(result.data.suggestion):null,
  result.usage?.input??null,result.usage?.output??null,cmd.request);
 if(!ready)return {status:503};
 if(!canEdit()||JSON.stringify(refinementPlan(env,plan,actor))!==JSON.stringify(p))return {status:403};
 const current=state();
 if(current.epoch!==s.epoch||current.version!==s.version)return {status:409};
 return {status:200,body:{mode:'provider',request:cmd.request,text:result.data.suggestion,inputTokens:result.usage.input,outputTokens:result.usage.output,
  estimatedNanoUSD:result.usage.input*p.inputNanoUSDPerToken+result.usage.output*p.outputNanoUSDPerToken}};
}
