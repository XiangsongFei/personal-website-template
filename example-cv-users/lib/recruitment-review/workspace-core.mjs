import {alteredTitle,changedChoices,contradictsJob,jobTitle} from './job-claims.mjs';
import {fieldsToReplace,replacementTitle} from './source-mode.mjs';
import {editChangedClaim,unsupportedAmounts} from './claims.mjs'
import { professionalRequest, trialRequest } from '../recruitment-prompts/professional.mjs';
import { check, compareText } from '../recruitment-prompts/review.mjs';
import { allowedText } from '../recruitment-ai/contract.ts';
import { dimensions, labels, terms } from '../matching/model.ts';

const requireValue = (v, code) => { if (!v) throw Error(code); };
const status = { DENIED:403, STALE:409, REQUEST_CONFLICT:409, LIMIT:429, PENDING:503,
  OFFLINE:503, UNKNOWN:504, SOURCE:422, FORMAT:422, CONFIRM:422, NO_BATCH:403 };

function context({basis,task,language,brief,action,replaceField},pin,current=false) {
  const {job,profile,company}=basis, en=language==='en', col=en?1:0;
  const rows=[];
  if(basis.draftJob){
    requireValue(!job&&!company&&!profile&&replaceField===undefined&&
      ['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT'].includes(task),'SOURCE');
    // History and adoption re-read the immutable source of the pinned proposal.
    // There is no old job or dummy title to include in the empty editor.
    if(action!=='generate')return {source:[],language,task,revision:pin};
    requireValue(typeof brief==='string'&&brief.trim()&&brief.length<=1800,'SOURCE');
    rows.push({scope:'job',text:brief});
  }
  if(job){
    if(replaceField!==undefined)requireValue(fieldsToReplace.includes(replaceField)&&brief&&!profile,'SOURCE');
    const {title,spec}=job;
    rows.push({scope:'job',text:replaceField==='title'?replacementTitle(brief):title});
    for(const field of dimensions){
      if(replaceField===field)continue;
      const values=spec[field].map(code=>terms[field][code][col]);
      if(!values.length)continue;
      const any=field==='skills'&&spec.skillMode==='any';
      rows.push({scope:'job',text:labels[field][col]+': '+values.join(any?(en?' or ':' 或 '):(en?' and ':' 和 '))});
    }
    if(spec.years!==null&&replaceField!=='years')rows.push({scope:'job',text:labels.years[col]+': '+spec.years});
    if(brief!==undefined){
      requireValue(!profile&&typeof brief==='string'&&brief.trim()&&brief.length<=1800,'SOURCE');
      if(replaceField!=='title')rows.push({scope:'job',text:brief});
    }
    if(company)rows.push({scope:'job',text:company});
  }
  if(profile){
    const details=[profile.projects,profile.experience,profile.education,
      ...(profile.skills??[]).map(code=>terms.skills[code]?.[col])].filter(Boolean);
    requireValue(details.length,'SOURCE');
    for(const text of details)rows.push({scope:'profile',authorized:true,text});
  }
  requireValue(rows.every(r=>allowedText(r.text)),'SOURCE');
  return (current?trialRequest:professionalRequest)(task,language,pin,rows);
}

function changedClaim(material,text,ctx){
  // Recheck the stored evidence, not just the previous draft or model wording.
  const source=(material.source??ctx.source)
    .filter(row=>ctx.task==='AUTHORIZED_PROFILE_SUMMARY'||row.scope==='job')
    .map(row=>row.text).join('\n');
  return alteredTitle(material.sourceTitle,text)||changedChoices(ctx.task,material.suggestion,text)||
    editChangedClaim(material.suggestion,text,source);
}
// A citation must back the claim itself. A profile is not an offer from the employer.
function verifyLines(ctx,lines){
  const source=new Map(ctx.source.map(row=>[row.id,row]));
  const numeric=value=>value.normalize('NFKC').match(/\d+(?:[.,]\d+)?%?/gu)??[];
  requireValue(Array.isArray(lines)&&lines.length>0,'FORMAT');
  for(const line of lines){
    requireValue(line.sources?.length&&line.sources.every(id=>source.has(id)),'FORMAT');
    const rows=line.sources.map(id=>source.get(id));
    const evidence=rows.map(row=>row.text);
    const benefits=rows.filter(row=>ctx.task==='AUTHORIZED_PROFILE_SUMMARY'||row.scope==='job');
    requireValue(!unsupportedAmounts(evidence.join('\n'),line.text,benefits.map(row=>row.text).join('\n')),'FORMAT');
    const tokens=numeric(evidence.join(' '));
    for(const number of numeric(line.text)){
      const index=tokens.indexOf(number);
      requireValue(index>=0,'FORMAT');
      tokens.splice(index,1);
    }
  }
}

// Called within the host's atomic version check. A saved edit is not approval.
function draftTransition(cmd,current,original,ctx){
  const {action,proposal,confirmed,text}=cmd;
  const undo=action==='undo',adopted=action==='adopt';
  requireValue(undo||adopted||action==='save','DENIED');
  if(undo)requireValue(confirmed===true&&current.adopted,'CONFIRM');
  else{
    requireValue(original&&typeof text==='string'&&text.trim()&&text.length<=4000&&allowedText(text),'SOURCE');
    if(adopted)requireValue(confirmed===true&&current.proposal===proposal&&current.text===text&&!current.adopted,'CONFIRM');
  }
  const editIssues=compareText(original.suggestion,undo?current.text:text);
  // Manual edits remain private. Never adopt a changed numeric claim just
  // because a prior proposal had a valid citation.
  if(changedClaim(original,undo?current.text:text,ctx))editIssues.push('CLAIM_CHANGED');
  if(adopted){
    requireValue(!editIssues.includes('CLAIM_CHANGED'),'CONFIRM');
    const evidence={...ctx,source:original.source??ctx.source};
    verifyLines(evidence,original.lines);
    // Approval also checks earlier stored proposals. Do not mutate history or
    // treat a saved historical document as a current independent baseline.
    requireValue(!contradictsJob(evidence,{...original,draft:original.lines},original.sourceTitle),'CONFIRM');
    requireValue(!editIssues.includes('NUMBERS'),'CONFIRM');
  }
  return {version:current.version+1,proposal:undo?current.proposal:proposal,editIssues,
    text:undo?current.text:text,adopted,action,confirmed:confirmed===true,at:Date.now()};
}
function reviewedOutput(ctx,output,cmd){
  const {request}=cmd;
  const report=check(ctx,output,null);
  // No independent gold is supplied by a model. Require explicit human review.
  requireValue(!report.issues.some(k=>['FORMAT','SOURCE','CONTEXT','COVERAGE','LOGIC','ATOM','ROOT','INCOMPLETE_TREE','CONFLICT_SOURCE'].includes(k)),'FORMAT');
  verifyLines(ctx,output.draft);
  const sourceTitle=jobTitle(cmd);
  requireValue(!contradictsJob(ctx,output,sourceTitle),'FORMAT');
  const text=output.draft.map(line=>line.text).join('\n');
  requireValue(text.length<=4000,'FORMAT');
  return {proposal:request,...(sourceTitle?{sourceTitle}:{}),...(cmd.replaceField?{replaceField:cmd.replaceField}:{}),...(cmd.brief===undefined?{}:{brief:cmd.brief}),source:ctx.source,suggestion:text,lines:output.draft,issues:report.issues,
    review:output.review, facts:output.facts,nodes:output.nodes,roots:output.roots};
}
export {context,changedClaim,draftTransition,reviewedOutput,status,requireValue};
