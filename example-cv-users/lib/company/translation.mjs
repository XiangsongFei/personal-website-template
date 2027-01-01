/* global __ECV_TEST_COMPOSITION__:readonly */
import {createHash} from 'node:crypto';
import {parseAiCommand,selectedAiInput} from '../ai/contract.ts';
import {responsesProvider} from '../ai/provider.ts';
import {productionBuild} from '../production-build.ts';
import {consistent,translationTransport,trialTranslationApproval,validGlossary} from './translation-policy.mjs';
import {matchId} from './model.ts';
import {translationPair,eligibleText,fieldLimit} from './translation-fields.ts';

const fixtureBuild=!productionBuild||(typeof __ECV_TEST_COMPOSITION__!=='undefined'&&__ECV_TEST_COMPOSITION__);
const digest=s=>createHash('sha256').update(s).digest('hex');
export const translationAction=action=>action==='suggestTranslation'||action==='checkTranslation';

// Explicit, expiring permission in addition to the editor role. No personal or hiring fallback.
export function translationPlan(env,plan,actor){
  const raw=env.ECV_COMPANY_TRANSLATION;
  if(typeof raw!=='string'||raw.length>6144)return;
  let p;
  try{p=JSON.parse(raw);}
  catch(error){if(error instanceof SyntaxError)return;throw error;}
  if(!p||!validGlossary(p.glossary)||p.org!==plan.org||p.actor!==actor||!matchId(actor)||p.epoch!==plan.epoch||
    !Number.isSafeInteger(p.until)||p.until<=Date.now()||plan.validUntil<=Date.now()||
    !Number.isSafeInteger(p.cap)||p.cap<1||p.cap>1000||p.model!=='gpt-6.2-sol')return;
  if(p.mode==='synthetic'&&fixtureBuild&&typeof env.ECV_COMPANY_TRANSLATION_FIXTURE?.fetch==='function')return p;
  if(p.mode==='provider'&&typeof env.ECV_COMPANY_TRANSLATION_KEY==='string'&&
     env.ECV_COMPANY_TRANSLATION_KEY.trim()){
    if(!plan.virtual)return p;
    const ticket=trialTranslationApproval(env.ECV_COMPANY_TRANSLATION_APPROVAL,plan,p);
    if(ticket)return {...p,ticket};
  }
}

function prepare(cmd,s){
  const {action,source,target,field,item,request,text}=cmd;
  const keys=['op','org','translationMode','epoch','action','request','expected','field','item','source','target','text','targetDigest','sourceDigest',
    ...(action==='checkTranslation'?['suggestionDigest']:[])];
  if(cmd.regenerate!==undefined){
    if(!matchId(cmd.regenerate)||cmd.regenerate===cmd.request)return;
    keys.push('regenerate');
  }
  if(cmd.page!==undefined)keys.push('page');
  if(!translationAction(action)||cmd.op!=='companySite'||Object.keys(cmd).length!==keys.length||
    !keys.every(k=>Object.hasOwn(cmd,k))||typeof field!=='string'||item!==null&&!matchId(item)||
    !matchId(request)||!eligibleText(text,field))return;
  const pair=translationPair(s.draft,item,field);
  const command=parseAiCommand({requestId:request,mode:'translate',binding:null,
    section:item?'projects':'introduction',source,target,text});
  if(!pair||!command||pair[target]!==''||digest(pair[target])!==cmd.targetDigest||
    digest(pair[source])!==cmd.sourceDigest)return;
  return {...selectedAiInput(command),limit:fieldLimit(field)};
}

// Called only from the named company object. All SQL up to reservation is
// synchronous. A crash, abort or missing receipt consumes the slot indefinitely.
export async function translateCompany(env,plan,actor,cmd,sql,state,canEdit){
  const p=translationPlan(env,plan,actor);
  if(!p||!canEdit()||plan.org!==cmd.org)return {status:403};
  if(cmd.translationMode!==p.mode||cmd.epoch!==p.epoch)return {status:409};
  const s=state();
  if(cmd.expected!==s.version||s.epoch!==plan.epoch)return {status:409};
  const input=prepare(cmd,s);
  if(!input)return {status:400};
  const terms=p.glossary?.filter(term=>cmd.text.includes(term[cmd.source]));
  if(terms?.length)input.glossary=terms;
  let fingerprint=digest(JSON.stringify([plan.org,plan.epoch,actor,p.mode,cmd.expected,cmd.field,cmd.item,
    cmd.sourceDigest,cmd.targetDigest,input,...(p.ticket?[p.ticket]:[])]));
  sql(`CREATE TABLE IF NOT EXISTS company_translations (
    request TEXT PRIMARY KEY, fingerprint TEXT UNIQUE, created INTEGER, mode TEXT, model TEXT,
    status TEXT, answer TEXT, input_tokens INTEGER, output_tokens INTEGER)`);
  if(cmd.regenerate){
    // One deliberate new suggestion per confirmed original response. Never
    // retry an unknown, pending, invalid, cross-field or already retried call.
    const parent=sql("SELECT fingerprint FROM company_translations WHERE request=? AND status='ready'",cmd.regenerate)[0];
    if(parent?.fingerprint!==fingerprint)return {status:409};
    fingerprint=digest(JSON.stringify(['second',fingerprint,cmd.regenerate]));
  }
  const prior=sql('SELECT * FROM company_translations WHERE request=? OR fingerprint=?',cmd.request,fingerprint);
  if(cmd.action==='checkTranslation'){
    const row=prior[0];
    return row?.status==='ready'&&row.request===cmd.request&&row.fingerprint===fingerprint&&
      row.answer===cmd.suggestionDigest?{status:200,body:{verified:cmd.request}}:{status:409};
  }
  if(prior.length)return {status:409};
  if(sql('SELECT count(*) AS n FROM company_translations WHERE mode=?',p.mode)[0].n>=p.cap)return {status:429};
  if(sql("SELECT count(*) AS n FROM company_translations WHERE mode=? AND status='pending' AND created>?",
    p.mode,Date.now()-30000)[0].n)return {status:429};
  sql("INSERT INTO company_translations VALUES (?,?,?,?,?,'pending',NULL,NULL,NULL)",
    cmd.request,fingerprint,Date.now(),p.mode,p.model);
  const synthetic=p.mode==='synthetic';
  const provider=responsesProvider({model:p.model,apiKey:synthetic?'synthetic':env.ECV_COMPANY_TRANSLATION_KEY,
    transport:translationTransport(synthetic?(_url,init)=>env.ECV_COMPANY_TRANSLATION_FIXTURE.fetch('https://fixture.invalid/translate',
      {method:'POST',body:init.body,signal:init.signal}):fetch,cmd.request)});
  const result=await provider(input);
  const ready=result.state==='ready'&&eligibleText(result.data.suggestion,cmd.field)&&
    consistent(input,result.data.suggestion)&&result.usage.input>0&&result.usage.output>0;
  sql('UPDATE company_translations SET status=?,answer=?,input_tokens=?,output_tokens=? WHERE request=?',
    ready?'ready':result.state==='ready'?'invalid':result.state,ready?digest(result.data.suggestion):null,
    result.usage?.input??null,result.usage?.output??null,cmd.request);
  if(!ready)return {status:503};
  if(!canEdit()||JSON.stringify(translationPlan(env,plan,actor))!==JSON.stringify(p))return {status:403};
  const current=state();
  if(current.epoch!==s.epoch||current.version!==s.version)return {status:409};
  return {status:200,body:{request:cmd.request,mode:p.mode,text:result.data.suggestion,notes:result.data.facts_to_confirm}};
}
