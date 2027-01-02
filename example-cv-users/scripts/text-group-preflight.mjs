// Offline only. No credential input, environment lookup, or live transport.
// Covers one explicitly isolated text-purpose lane, not production permission.
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {decodeRoutes} from '../lib/ai/purpose-routes.mjs';
import {inspect} from './company-translation-preflight.mjs';
import {virtualPlan,publisherAllowed} from '../lib/company/virtual.mjs';
import {planStamp,trialOrg as org} from '../lib/recruitment-review/trial.mjs';
import {refinementAction,refinementPlan} from '../lib/company/refinement.mjs';
import {translationAction} from '../lib/company/translation.mjs';
import {companyApi,createCompanyEngine} from '../lib/company/service.mjs';
import {emptyCompany} from '../lib/company/model.ts';
import {copySamples} from '../lib/company/refinement-samples.ts';
import {digestText} from '../lib/company/translation-fields.ts';
import {maxInputTokens,maxOutputTokens} from '../lib/ai/contract.ts';

const base={productionApproved:false,activation:false,credentialsVerified:false,liveDispatches:0,authority:'operator-metadata-only'};
const blocked=code=>({...base,state:'BLOCKED',code});
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const offline={getByName(){throw Error('OFFLINE');}};
const names=['ECV_COMPANY_STORE','ECV_COMPANY_ADDRESSES','ECV_REVIEW_STATE','USERS_OWNER_AI_OPENAI_KEY'];
const stamp=trial=>createHash('sha256').update(JSON.stringify(planStamp(trial))).digest('hex');
const makeEnv=(m,routes)=>({ECV_REVIEW_MODE:'private-v1',ECV_REVIEW_ORGS:org,ECV_REVIEW_TRIAL:JSON.stringify(m.trial),
 ECV_ENTERPRISE_PREVIEW:JSON.stringify(m.preview),ECV_VIRTUAL_PUBLISHER:JSON.stringify(m.lease),
 ECV_AI_PURPOSE_ROUTES:JSON.stringify(routes),USERS_OWNER_AI_OPENAI_KEY:'OFFLINE-SYNTHETIC-TEXT',
 ECV_COMPANY_STORE:offline,ECV_COMPANY_ADDRESSES:offline,ECV_REVIEW_STATE:offline});
export function checkText(data){
 try{
  if(!exact(data,['routes','lane','metadata','allocation','confirmation']))return blocked('MANIFEST');
  const {routes,lane,metadata:m,allocation:a}=data,cfg=decodeRoutes(JSON.stringify(routes));
  if(!cfg||!['translation','copy'].includes(lane)||!cfg[lane]||
     ['translation','copy','enterprise','seeker'].some(k=>k!==lane&&cfg[k]!=null))return blocked('ONE_ISOLATED_LANE');
  if(data.confirmation!=='ONE-FICTIONAL-TEXT-REQUEST')return blocked('CONFIRMATION');
  const keys=['trial','preview','lease','status','approval','bindings','used','requested',...(lane==='translation'?['translation']:[])];
  if(!exact(m,keys)||!Array.isArray(m.bindings)||m.bindings.length!==names.length||!names.every(n=>m.bindings.includes(n))||
     m.used!==0||m.requested!==1)return blocked('SCOPE_OR_USAGE');
  const env=makeEnv(m,routes),plan=virtualPlan(env);
  if(!plan||!publisherAllowed(plan,plan.owner,m.status)||m.status.stamp!==stamp(m.trial)||
     !Number.isSafeInteger(m.status.version)||m.status.version<1||
     !Number.isSafeInteger(m.status.receipt.at)||m.status.receipt.at<=0)return blocked('LEASE_OR_DECISION');
  if(lane==='translation'){
   if(inspect(m,routes).code!=='METADATA_MATCH_ONLY'||m.translation?.cap!==1)return blocked('TRANSLATION_TICKET');
  }else{
   if(!refinementPlan({...env,ECV_COMPANY_REFINEMENT_APPROVAL:JSON.stringify(m.approval)},plan,plan.owner))return blocked('COPY_TICKET');
  }
  if(!exact(a,['purpose','ticket','model','until','priceId','inputNanoUSDPerToken','outputNanoUSDPerToken','maxNanoUSD','operatorConfirmed'])||
     a.purpose!=='text-group-single-use-v1'||a.ticket!==cfg[lane]||a.model!==m.approval.model||
     !Number.isSafeInteger(a.until)||a.until<=Date.now()||a.until>m.approval.until||a.operatorConfirmed!==true||
     typeof a.priceId!=='string'||!/^[A-Za-z0-9._-]{1,80}$/.test(a.priceId)||
     ![a.inputNanoUSDPerToken,a.outputNanoUSDPerToken,a.maxNanoUSD].every(n=>Number.isSafeInteger(n)&&n>0))return blocked('ALLOCATION');
  const held=a.inputNanoUSDPerToken*maxInputTokens+a.outputNanoUSDPerToken*maxOutputTokens;
  if(!Number.isSafeInteger(held)||held>a.maxNanoUSD||
    lane==='copy'&&['priceId','inputNanoUSDPerToken','outputNanoUSDPerToken','maxNanoUSD'].some(k=>a[k]!==m.approval[k]))return blocked('BUDGET');
  return {...base,state:'METADATA_ONLY',lane,heldNanoUSD:held,source:'fixed-fictional-sample',limit:1};
 }catch{return blocked('MANIFEST');}
}
// Synthetic metadata generated locally, never a template for a real approval.
export function fixture(lane){
 const id=randomUUID,now=Date.now(),until=now+60000,owner=id();
 const trial={org,owner,mode:'simulated',until,requests:5,hold:1,cap:60,simulatedReviewer:{id:id(),appointment:id(),expiresAt:until}};
 const lease={mode:'virtual-site-v1',org,owner,receipt:id(),approval:id(),epoch:1,issuedAt:now-2000,validUntil:until,confirmed:true,slug:'fictional-studio'};
 const s=stamp(trial),status={org,role:'owner',mode:'simulated',synthetic:true,certified:false,state:'test_only',stamp:s,version:2,
  receipt:{org,id:lease.receipt,at:now-3000,mode:'simulated',certified:false,action:'grant',stamp:s,version:2,state:'test_only'}};
 const routes={layout:'by-purpose-v1',translation:null,copy:null,enterprise:null,seeker:null};routes[lane]=id();
 const translation={actor:owner,org,epoch:1,until,cap:1,mode:'provider',model:'gpt-6.2-sol'};
 const rates={priceId:'synthetic-no-billing',inputNanoUSDPerToken:1,outputNanoUSDPerToken:2,maxNanoUSD:50000};
 const approval=lane==='translation'?{...translation,purpose:'company-translation-v1',approval:lease.approval,ticket:routes.translation,
  credentialPurpose:'text-v1',state:'active',issuedAt:now-1000}:{actor:owner,org,epoch:1,until,cap:1,model:translation.model,
  purpose:'company-refinement-v1',approval:lease.approval,ticket:routes.copy,credentialPurpose:'text-v1',state:'active',issuedAt:now-1000,...rates};
 return {routes,lane,metadata:{trial,preview:{mode:'synthetic-owner-v1',owner,until},lease,status,approval,bindings:[...names],used:0,requested:1,
  ...(lane==='translation'?{translation}:{})},allocation:{purpose:'text-group-single-use-v1',ticket:routes[lane],model:translation.model,until,...rates,operatorConfirmed:true},
  confirmation:'ONE-FICTIONAL-TEXT-REQUEST'};
}
// Real company gateway and SQLite ledger with a closed in-process transport.
// Crucially there is no live fallback, even for malformed fixture commands.
let rehearsalActive=false;
export async function rehearse(lane,scenario,confirmation){
 if(!['translation','copy'].includes(lane)||!['success','timeout'].includes(scenario)||confirmation!=='REHEARSE-OFFLINE')return blocked('REHEARSAL_CONFIRMATION');
 const data=fixture(lane),pre=checkText(data);
 if(pre.state!=='METADATA_ONLY')return blocked('FIXTURE_GATE');
 const {metadata:m,routes}=data,actor=m.lease.owner,env=makeEnv(m,routes);
 if(lane==='translation'){env.ECV_COMPANY_TRANSLATION=JSON.stringify(m.translation);env.ECV_COMPANY_TRANSLATION_APPROVAL=JSON.stringify(m.approval);}
 else env.ECV_COMPANY_REFINEMENT_APPROVAL=JSON.stringify(m.approval);
 if(rehearsalActive)return blocked('REHEARSAL_IN_PROGRESS');
 const db=new DatabaseSync(':memory:');rehearsalActive=true;let dispatches=0,engine;
 const storage={sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},transactionSync(fn){
  db.exec('BEGIN');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  const input=JSON.parse(JSON.parse(init.body).input);
  if(url!=='https://api.openai.com/v1/responses'||init.headers.authorization!=='Bearer OFFLINE-SYNTHETIC-TEXT'||
    input.text!==copySamples.zh||input.source!=='zh'||input.target!==(lane==='translation'?'en':'zh')||
    input.mode!==(lane==='translation'?'translate':'refine')||dispatches!==0)throw Error('OFFLINE_TRANSPORT_BLOCKED');
  dispatches++;
  if(scenario==='timeout')throw Object.assign(Error('fixture-timeout'),{name:'TimeoutError'});
  const suggestion=lane==='translation'?'The fictional garden has 2 paths.':'虚构花园设有 2 条步道。';
  return Response.json({status:'completed',model:m.approval.model,service_tier:'default',usage:{input_tokens:100,output_tokens:20},
   output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion,change_notes:[],facts_to_confirm:[]})}]}]});
 };
 try{
  engine=createCompanyEngine(storage);
  env.ECV_COMPANY_ADDRESSES={getByName:()=>({directory:()=>null})};
  env.ECV_REVIEW_STATE={getByName:()=>({run:()=>({status:200,body:m.status})})};
  env.ECV_COMPANY_STORE={getByName:()=>({run:(team,who,cmd)=>translationAction(cmd.action)?engine.translate(env,virtualPlan(env),who,team,cmd):
   refinementAction(cmd.action)?engine.refine(env,virtualPlan(env),who,team,cmd):engine.run(virtualPlan(env),who,team,cmd,'')})};
  const send=(action,extra={})=>companyApi(env,actor,{op:'companySite',org,action,request:randomUUID(),...extra},()=>{throw Error('NO_REAL_LOOKUP');},m.status);
  const draft=emptyCompany();draft.zh.introduction=copySamples.zh;
  if((await send('save',{draft,expected:0})).status!==200)return blocked('FIXTURE_SAVE');
  const sourceDigest=await digestText(copySamples.zh);
  const cmd={request:randomUUID(),epoch:1,expected:1,sourceDigest,...(lane==='translation'?{translationMode:'provider',field:'introduction',item:null,source:'zh',target:'en',text:copySamples.zh,targetDigest:await digestText('')}:{lang:'zh',confirm:true})};
  const action=lane==='translation'?'suggestTranslation':'suggestRefinement',check=lane==='translation'?'checkTranslation':'checkRefinement';
  const wrong=await send(action,{...cmd,sourceDigest:await digestText('wrong')});
  if(wrong.status===200||dispatches!==0)return blocked('UNCONFIRMED_INPUT');
  const r=await send(action,cmd);engine=createCompanyEngine(storage);
  const duplicate=await send(action,{...cmd,request:randomUUID()});
  if(duplicate.status===200||dispatches!==1)return blocked('DUPLICATE');
  const before=(await send('load')).body;
  if(before.draft.zh.introduction!==copySamples.zh||before.draft.en.introduction!==''||before.published)return blocked('AUTOMATIC_CHANGE');
  if(scenario==='timeout'){
   const table=lane==='translation'?'company_translations':'company_refinements';
   const row=db.prepare('SELECT status FROM '+table).get();
   return r.status===503&&row.status==='timeout'?{...base,state:'OFFLINE_PASS',lane,scenario,syntheticDispatches:dispatches,frozen:true,automaticSave:false}:blocked('FREEZE');
  }
  if(r.status!==200||!r.body?.text)return blocked('FIXTURE_RESPONSE');
  const verification=await send(check,{...cmd,suggestionDigest:await digestText(r.body.text)});
  if(verification.body?.verified!==cmd.request)return blocked('FIXTURE_CONFIRMATION');
  const next=structuredClone(before.draft);next[lane==='translation'?'en':'zh'].introduction=r.body.text;
  if((await send('save',{draft:next,expected:1})).status!==200)return blocked('MANUAL_SAVE');
  engine=createCompanyEngine(storage);
  const after=(await send('load')).body;
  if(after.draft[lane==='translation'?'en':'zh'].introduction!==r.body.text||after.published)return blocked('READBACK');
  return {...base,state:'OFFLINE_PASS',lane,scenario,syntheticDispatches:dispatches,manualConfirmation:true,manualSave:true,reopened:true,automaticSave:false};
 }catch{return blocked('REHEARSAL_FAILED');}
 finally{globalThis.fetch=original;rehearsalActive=false;db.close();}
}
if(import.meta.main){
 let out=blocked('USAGE');
 try{
  const [action,lane,scenario,confirm]=process.argv.slice(2);
  if(action==='--preflight'&&!lane){
   let n=0;const chunks=[];for await(const b of process.stdin){n+=b.length;if(n>32768)throw Error();chunks.push(b);}
   out=checkText(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  }else if(action==='--rehearse')out=await rehearse(lane,scenario,confirm);
 }catch{out=blocked('INPUT');}
 console.log(JSON.stringify(out));if(out.state==='BLOCKED')process.exitCode=2;
}
