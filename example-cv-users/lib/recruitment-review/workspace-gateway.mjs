// The only values forwarded to the private service are verified projections.
// Never forward cookies, the user's token, a browser-supplied identity or a card snapshot.
import { fieldsToReplace, selectedSourceNeedsChoice } from './source-mode.mjs';
import { uuid } from '../business/protocol.mjs';
import { valid } from '../matching/model.ts';

const tasks = ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT',
  'AUTHORIZED_PROFILE_SUMMARY','INTERVIEW_QUESTIONS','INVITATION_DRAFT'];
// Exactly one transport: the old service binding or one approved outbound
// mTLS certificate on Users. The inbound command cannot choose a URL.
function editorTarget(env){
  // Deliberately exclusive even if the trial manifest is malformed.
  if(env.ECV_REVIEW_TRIAL!==undefined)return null;
  const {ECV_REVIEW_TRANSPORT:transport,ECV_REVIEW_ORIGIN:origin,ECV_REVIEW_SERVICE:service}=env;
  if(transport===undefined&&origin===undefined){
    return typeof service?.fetch==='function'?{binding:service,url:'https://editor.invalid/internal/materials'}:null;
  }
  if(service!==undefined||typeof transport?.fetch!=='function'||typeof origin!=='string'||
     !/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/u.test(origin))return null;
  try{
    if(new URL(origin).origin!==origin)return null;
  }catch(error){
    if(error instanceof TypeError)return null;
    throw error;
  }
  return {binding:transport,url:origin+'/editor/internal/materials'};
}
export function editorEnabled(env,org) {
  const ids=typeof env.ECV_REVIEW_ORGS==='string'?env.ECV_REVIEW_ORGS.split(','):[];
  return env.ECV_REVIEW_MODE==='private-v1'&&!!editorTarget(env)&&uuid(org)&&
    ids.every(x=>uuid(x))&&new Set(ids).size===ids.length&&ids.includes(org);
}
const fail=status=>Response.json({unavailable:true},{status});
const revision=n=>Number.isSafeInteger(n)&&n>0;
export function validateMaterial(actor,cmd){
  const {job,version,card,consent,task,language,action,request,expected,text,confirmed,proposal}=cmd;
  if(!uuid(actor)||!tasks.includes(task)||!['zh','en'].includes(language)||
    !['load','generate','save','adopt','undo'].includes(action)||
    !uuid(request)||!Number.isSafeInteger(expected)||expected<0||
    Object.keys(cmd).some(k=>!['op','org','job','version','card','consent','task','language','action','request','expected','brief','draftJob','replaceField','text','confirmed','proposal'].includes(k)))
    return 400;
  const profile=tasks.indexOf(task)>=3, summary=task==='AUTHORIZED_PROFILE_SUMMARY';
  if(cmd.brief!==undefined&&(profile||action!=='generate'||typeof cmd.brief!=='string'||!cmd.brief.trim()||cmd.brief.length>1800))return 400;
  if(profile?(!uuid(card)||!revision(consent)):(card!==undefined||consent!==undefined))return 400;
  const fresh=cmd.draftJob!==undefined, replacing=cmd.replaceField!==undefined;
  if(fresh&&(profile||!uuid(cmd.draftJob)||replacing||(action==='generate'&&!cmd.brief)))return 400;
  if(replacing&&(profile||action!=='generate'||!cmd.brief||!fieldsToReplace.includes(cmd.replaceField)))return 400;
  if(!fresh&&selectedSourceNeedsChoice(cmd.brief,cmd.replaceField))return 400;
  if(summary||fresh?(job!==undefined||version!==undefined):(!uuid(job)||!revision(version)))return 400;
  if(['save','adopt'].includes(action)&&(!uuid(proposal)||typeof text!=='string'||!text.trim()||text.length>4000))return 400;
  if(['adopt','undo'].includes(action)&&confirmed!==true)return 422;
  return 0;
}
export async function editorGateway(env,actor,cmd,stages,lookup){
  if(!editorEnabled(env,cmd.org)||!stages.includes(9)||!stages.includes(11))return fail(404);
  const issue=validateMaterial(actor,cmd);
  if(issue)return fail(issue);
  const {org,job,version,card,consent,task,language,action,request,expected,text,confirmed,proposal}=cmd;
  const profile=tasks.indexOf(task)>=3, summary=task==='AUTHORIZED_PROFILE_SUMMARY';
  async function resolve(){
  // Limit the catalogue walk. If membership cannot be confirmed, stay closed.
  let team;
  for(let page=0;page<4;page++){
    const rows=await lookup({op:'organizations',page});
    if(!Array.isArray(rows))return fail(503);
    team=rows.find(x=>x.org===org);
    if(team||rows.length<13)break;
  }
  if(!team||team.state!=='approved'||!['owner','admin','hr'].includes(team.role))return fail(403);
  const basis={org,actor,role:team.role,member:team.memberRef??null,organizationRevision:team.revision};
  if(cmd.draftJob)basis.draftJob=cmd.draftJob;
  else if(!summary){
    const jobs=await lookup({op:'jobs',org});
    const current=jobs.find(x=>x.id===job);
    if(!current||current.revision!==version||!valid(current.spec))return fail(409);
    basis.job={id:job,version,title:current.title,spec:current.spec};
  }
  if(profile){
    const data=await lookup({op:'inspect',org,id:card,revision:consent});
    const item=data.items.find(x=>x.id===card&&x.revision===consent);
    if(!item)return fail(403);
    if(task==='INVITATION_DRAFT'){
      if(!stages.includes(10)||!item.contact)return fail(403);
      basis.company=team.name;
    }
    // Identity, external links and contact fields are not part of any prompt.
    const {projects,experience,education}=item.disclosure;
    basis.profile={id:card,revision:consent,projects,experience,
      ...(summary?{education,skills:item.facts.skills}:{})};
  }
  return basis;
  }
  const basis=await resolve();
  if(basis instanceof Response)return basis;
  const body=JSON.stringify({basis,task,language,action,request,expected,brief:cmd.brief,replaceField:cmd.replaceField,
    ...(['save','adopt'].includes(action)?{text,proposal}:{}),confirmed:confirmed===true});
  const target=editorTarget(env);
  if(!target)return fail(404);
  const response=await target.binding.fetch(target.url,{
    method:'POST',headers:{'Content-Type':'application/json'},body,redirect:'manual',signal:AbortSignal.timeout(15000)
  });
  if(response.status===422&&action==='generate'&&response.headers.get('content-type')?.includes('application/json')){
    const rejection=await response.json();
    if(['OUTPUT_TRUNCATED','NO_USABLE_OUTPUT'].includes(rejection?.code))return Response.json({unavailable:true,code:rejection.code,retry:false},{status:422});
  }
  if(!response.ok)return fail([400,403,409,422,429,503,504].includes(response.status)?response.status:503);
  const result=await response.json();
  // Every successful response can carry private material. A role or source
  // can change while loading or persisting it, not just during generation.
  // Re-read before returning the payload; do not repeat the write.
  {
    const current=await resolve();
    if(current instanceof Response)return current;
    if(JSON.stringify(current)!==JSON.stringify(basis))return fail(403);
  }
  if(result.request!==request||result.action!==action||!Number.isSafeInteger(result.version))return fail(503);
  return Response.json(result);
}
