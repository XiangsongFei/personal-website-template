// Operator metadata only; no environment, secrets, identities or text are printed.
import {decodeRoutes} from '../lib/ai/purpose-routes.mjs';
import {personalPlan} from '../lib/matching/guidance-server.mjs';
import {inspect} from './company-translation-preflight.mjs';
import {preflight} from './trial/provider-preflight.mjs';
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).sort().join()===keys.slice().sort().join();
export function check(data){
 const result={translation:'OFF',enterprise:'OFF',seeker:'OFF',productionApproved:false,dispatches:0,credentialsVerified:false};
 const deny=()=>({...result,state:'BLOCKED'});
 try{
  if(!exact(data,['routes','bindings','translation','enterprise','seeker']))return deny();
  const raw=JSON.stringify(data.routes);
  const cfg=decodeRoutes(raw);
  // This offline checker covers three lanes only. A fourth active
  // refinement ticket requires its own review; never report it as all-off.
  if(cfg?.copy)return {...deny(),copy:'SEPARATE_COPY_REVIEW_REQUIRED'};
  if(!cfg||cfg.enterprise&&cfg.translation||!Array.isArray(data.bindings)||new Set(data.bindings).size!==data.bindings.length||
     !data.bindings.every(x=>['USERS_OWNER_AI_OPENAI_KEY','ECV_RECRUITMENT_AI_KEY','ECV_SEEKER_METER'].includes(x)))return deny();
  if(['translation','enterprise','seeker'].some(k=>!cfg[k]&&data[k]!==null))return deny();
  if(cfg.translation){
   result.translation=data.bindings.includes('USERS_OWNER_AI_OPENAI_KEY')&&
     data.translation?.used===0&&data.translation?.requested===1&&inspect(data.translation,cfg).code==='METADATA_MATCH_ONLY'?'METADATA_ONLY':'NEEDS_TRANSLATION_TICKET_OR_CAP';
  }
  const jobs=data.bindings.includes('ECV_RECRUITMENT_AI_KEY');
  if(cfg.enterprise)result.enterprise=jobs&&preflight(data.enterprise,Date.now(),cfg).stage==='STATIC_CHECKS_PASS'?'METADATA_ONLY':'NEEDS_INDEPENDENT_REVIEW_OR_BATCH';
  if(cfg.seeker){
   const grant=data.seeker;
   const env={ECV_AI_PURPOSE_ROUTES:raw,ECV_RECRUITMENT_AI_KEY:'offline-placeholder',ECV_SEEKER_GUIDE:JSON.stringify(grant),
    ECV_SEEKER_METER:{getByName(){throw Error('OFFLINE');}}};
   result.seeker=jobs&&data.bindings.includes('ECV_SEEKER_METER')&&exact(grant,['mode','ticket','actor','rate','limit','until','budgetNanoUSD'])&&
      personalPlan(env,grant.actor)?'METADATA_ONLY':'NEEDS_PERSONAL_GRANT_OR_METER';
  }
  return {...result,state:['translation','enterprise','seeker'].every(k=>['OFF','METADATA_ONLY'].includes(result[k]))?
   (['translation','enterprise','seeker'].some(k=>cfg[k])?'METADATA_ONLY':'ALL_OFF'):'BLOCKED'};
 }catch{return deny();}
}
if(import.meta.main){
 let r=check(null);
 try{
  let n=0;const list=[];
  for await(const b of process.stdin){n+=b.length;if(n>49152)throw Error();list.push(b);}
  r=check(JSON.parse(Buffer.concat(list).toString('utf8')));
 }catch{ /* never log inputs */ }
 console.log(JSON.stringify(r));if(r.state==='BLOCKED')process.exitCode=2;
}
