// Server-only selection of binding NAMES. Never accept environment names,
// access tokens, or routing policy in a client command. A route cannot grant
// eligibility: each caller also checks its own lease, subject and ledger.
import {uuid} from '../business/protocol.mjs';
const classic=Object.freeze({translation:'ECV_COMPANY_TRANSLATION_KEY',enterprise:'ECV_TRIAL_ENTERPRISE_KEY',seeker:'ECV_SEEKER_KEY'});
export const groupBindings=Object.freeze({
 translation:'USERS_OWNER_AI_OPENAI_KEY',
 copy:'USERS_OWNER_AI_OPENAI_KEY',
 enterprise:'ECV_RECRUITMENT_AI_KEY',
 seeker:'ECV_RECRUITMENT_AI_KEY'
});
export function decodeRoutes(raw){
 if(typeof raw!=='string'||raw.length>480)return;
 let cfg;
 try{cfg=JSON.parse(raw);}catch{return;}
 if(!cfg||Array.isArray(cfg)||cfg.layout!=='by-purpose-v1'||!['enterprise,layout,seeker,translation','copy,enterprise,layout,seeker,translation'].includes(Object.keys(cfg).sort().join()))return;
 const active=[cfg.translation,cfg.enterprise,cfg.seeker,...(Object.hasOwn(cfg,'copy')?[cfg.copy]:[])].filter(v=>v!==null);
 if(!active.every(x=>typeof x==='string'&&uuid(x))||new Set(active.map(x=>x.toLowerCase())).size!==active.length)return;
 return cfg;
}
const bound=x=>typeof x==='string'&&x.trim().length>0;
export function routeName(env,lane,ticket){
 if(lane!=='copy'&&!Object.hasOwn(classic,lane))return;
 // Stable legacy behavior. Never substitute a different key if one is absent.
 if(env.ECV_AI_PURPOSE_ROUTES===undefined){
  if(lane==='copy')return;
  const old=classic[lane];return bound(env[old])?old:undefined;
 }
 const routes=decodeRoutes(env.ECV_AI_PURPOSE_ROUTES);
 if(!routes||!routes[lane]||routes[lane]!==ticket)return;
 const name=groupBindings[lane];
 // Reject ambiguous legacy overrides and affording both purposes the same credential.
 if((lane==='copy'?env.ECV_COMPANY_REFINEMENT_KEY!==undefined:env[classic[lane]]!==undefined)||!bound(env[name])||env[name].trim()!==env[name])return;
 if(env.USERS_OWNER_AI_OPENAI_KEY===env.ECV_RECRUITMENT_AI_KEY)return;
 return name;
}
