import {routeName} from '../ai/purpose-routes.mjs';
import {uuid} from '../business/protocol.mjs';
import {ceiling,receive} from '../recruitment-review/responses-wire.mjs';
import {selectedEvidence,evidenceDigest} from './guidance.ts';
import {valid} from './model.ts';

export function personalPlan(env,actor){
  const raw=env.ECV_SEEKER_GUIDE;
  if(typeof raw!=='string'||raw.length>1600||!uuid(actor)||typeof env.ECV_SEEKER_METER?.getByName!=='function')return;
  let p;
  try{p=JSON.parse(raw);}catch(error){if(error instanceof SyntaxError)return;throw error;}
  if(p?.mode!=='personal-guide-v1'||p.actor!==actor||!uuid(p.ticket)||p.ticket===actor||
    !Number.isSafeInteger(p.until)||p.until<=Date.now()||!Number.isSafeInteger(p.limit)||p.limit<=0||
    !Number.isSafeInteger(p.budgetNanoUSD)||p.budgetNanoUSD<=0||!p.rate)return;
  try{
    const hold=ceiling(p.rate);
    if(hold<=p.budgetNanoUSD&&routeName(env,'seeker',p.ticket))return {...p,hold};
  }catch(error){
    if(!['RATE_CARD_REQUIRED','PROVIDER_EVIDENCE'].includes(error.message))throw error;
  }
}
export const guideRoom=id=>'personal-guide-v1/'+id;
const deny=status=>({status,body:{unavailable:true}});
function command(cmd){
  return cmd?.op==='selfGuide'&&cmd.confirmed===true&&uuid(cmd.request)&&valid(cmd.spec)&&
    ['zh','en'].includes(cmd.language)&&typeof cmd.digest==='string'&&/^[a-f0-9]{64}$/.test(cmd.digest)&&
    Object.keys(cmd).sort().join(',')==='confirmed,digest,fields,language,op,request,spec';
}

export async function selfGuide(env,actor,cmd,read){
  const plan=personalPlan(env,actor);
  if(!plan)return deny(404);
  if(!command(cmd))return deny(400);
  const current=async()=>{
    const fresh=await read({op:'compare',spec:cmd.spec});
    const rows=selectedEvidence(cmd.spec,fresh?.current,cmd.fields);
    return rows.length&&await evidenceDigest(rows)===cmd.digest?rows:null;
  };
  const rows=await current();
  if(!rows)return deny(409);
  const out=await env.ECV_SEEKER_METER.getByName(guideRoom(actor)).guide(actor,plan.ticket,cmd,rows);
  if(out.status!==200)return deny(out.status);
  if(!await current()||personalPlan(env,actor)?.ticket!==plan.ticket)return deny(409);
  return out;
}

// The model selects a grounded next step per line. It cannot return prose,
// a ranking, a suitability judgment, a new qualification or an application.
function payload(rows,lang,rate){
  const step={type:'object',additionalProperties:false,required:['id','action'],properties:{
    id:{type:'integer'},action:{type:'string',enum:['EXAMPLE','BOUNDARY','VERIFY','ASK']}}};
  return JSON.stringify({model:rate.model,service_tier:'default',store:false,max_output_tokens:rate.maxOutput,
    reasoning:{effort:'low'},instructions:'Help a job seeker prepare. For each row return its id and exactly one allowed action from options, in order. EXAMPLE means give a verified example, BOUNDARY means explain scope, VERIFY means check personal records, ASK means clarify alternatives with the employer. Unlisted is unknown. Never evaluate a person or recommend a hiring decision.',
    input:JSON.stringify({rows,lang}),text:{format:{type:'json_schema',strict:true,name:'personal_guidance',
      schema:{type:'object',required:['steps'],additionalProperties:false,properties:{steps:{type:'array',items:step}}}}}});
}

export async function guideRun(storage,p,cmd,rows,provider){
  if(!command(cmd)||!rows.length||await evidenceDigest(rows)!==cmd.digest||Date.now()>=p.until)return deny(403);
  const body=payload(rows,cmd.language,p.rate);
  if(new TextEncoder().encode(body).length+1024>p.rate.maxInput)return deny(413);
  const sql=(q,...args)=>storage.sql.exec(q,...args).toArray();
  sql('CREATE TABLE IF NOT EXISTS personal_guidance(request TEXT PRIMARY KEY, basis TEXT UNIQUE, ticket TEXT, at_ms INTEGER, state TEXT, hold INTEGER, observed TEXT)');
  const basis=cmd.digest+'-'+cmd.language;
  if(sql('SELECT 1 FROM personal_guidance WHERE request=? OR basis=?',cmd.request,basis).length)return deny(409);
  const meter=sql("SELECT count(*) n,coalesce(sum(hold),0) held,max(state='pending' OR state='unknown' OR state='overrun') blocked FROM personal_guidance")[0];
  if(meter.blocked||meter.n>=p.limit||meter.held>p.budgetNanoUSD-p.hold)return deny(429);
  sql("INSERT INTO personal_guidance VALUES(?,?,?,?,'pending',?,NULL)",cmd.request,basis,p.ticket,Date.now(),p.hold);
  await storage.sync();
  const settle=(state,receipt)=>sql('UPDATE personal_guidance SET state=?,observed=? WHERE request=?',state,JSON.stringify(receipt),cmd.request);
  if(Date.now()>=p.until){settle('expired',null);return deny(403);}
  let observed;
  try{
    const {text,...info}=await receive(await provider(body,cmd.request),p.rate);
    observed=info;
    if(info.estimate>p.hold){settle('overrun',info);return deny(429);}
    if(!info.usable)throw Error('UNUSABLE');
    const reply=JSON.parse(text);
    if(!reply||Object.keys(reply).join()!=='steps'||!Array.isArray(reply.steps)||reply.steps.length!==rows.length||
      !reply.steps.every((v,i)=>v&&v.id===rows[i].id&&Object.keys(v).length===2&&rows[i].options.includes(v.action)))throw Error('UNSUPPORTED');
    settle('complete',info);
    if(Date.now()>=p.until)return deny(403);
    return {status:200,body:{steps:reply.steps,request:cmd.request,digest:cmd.digest}};
  }catch{
    settle(observed?'invalid':'unknown',observed??null);
    return deny(observed?422:503);
  }
}
