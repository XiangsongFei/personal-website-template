import {editChangedClaim,unsupportedAmounts} from './claims.mjs'
// Private service-binding implementation. The trusted application gateway alone
// resolves identity, the employer's job and the current authorised projection.
// No public listener, provider, token, allowance or publication action by default.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { usageBook } from './usage.node.mjs';
import { professionalRequest, trialRequest } from '../recruitment-prompts/professional.mjs';
import { check, compareText } from '../recruitment-prompts/review.mjs';
import { allowedText } from '../recruitment-ai/contract.ts';
import { dimensions, labels, terms } from '../matching/model.ts';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requireValue = (v, code) => { if (!v) throw Error(code); };
const status = { DENIED:403, STALE:409, REQUEST_CONFLICT:409, LIMIT:429, PENDING:503,
  OFFLINE:503, UNKNOWN:504, SOURCE:422, FORMAT:422, CONFIRM:422, NO_BATCH:403 };

function context({basis,task,language,brief},pin,current=false) {
  const {job,profile,company}=basis, en=language==='en', col=en?1:0;
  const rows=[];
  if(job){
    const {title,spec}=job;
    rows.push({scope:'job',text:title});
    for(const field of dimensions){
      const values=spec[field].map(code=>terms[field][code][col]);
      if(!values.length)continue;
      const any=field==='skills'&&spec.skillMode==='any';
      rows.push({scope:'job',text:labels[field][col]+': '+values.join(any?(en?' or ':' 或 '):(en?' and ':' 和 '))});
    }
    if(spec.years!==null)rows.push({scope:'job',text:labels.years[col]+': '+spec.years});
    if(brief!==undefined){
      requireValue(!profile&&typeof brief==='string'&&brief.trim()&&brief.length<=1800,'SOURCE');
      rows.push({scope:'job',text:brief});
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
  return editChangedClaim(material.suggestion,text,source);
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

export function privateEditor({file,adapter,allocations,batch,providerOpening,promptEdition,timeout=10000}){
  requireValue(file&&file!==':memory:'&&typeof adapter?.generate==='function'&&
    typeof adapter?.receipt==='function'&&['simulated','provider'].includes(adapter.kind)&&
    Array.isArray(allocations)&&allocations.length&&batch,'OFFLINE');
  const shared=adapter.kind==='provider'?providerOpening:undefined;
  if(adapter.kind==='provider')requireValue(shared&&Number.isSafeInteger(shared.calls)&&shared.calls>=0&&shared.calls<=100&&
    Number.isSafeInteger(shared.occupied)&&shared.occupied>=0&&shared.occupied<=3_000_000_000,'BUDGET');
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS editor_drafts(
      pin TEXT NOT NULL, version INTEGER NOT NULL, org TEXT NOT NULL, actor TEXT NOT NULL,
      request TEXT NOT NULL, fingerprint TEXT NOT NULL, document TEXT NOT NULL,
      PRIMARY KEY(pin,version), UNIQUE(org,actor,request));
    CREATE TABLE IF NOT EXISTS editor_results(
      org TEXT NOT NULL, actor TEXT NOT NULL, request TEXT NOT NULL,
      pin TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY(org,actor,request));`);
  const latest=pin=>JSON.parse(db.prepare('SELECT document FROM editor_drafts WHERE pin=? ORDER BY version DESC LIMIT 1')
    .get(pin)?.document??'{"version":0,"text":"","adopted":false}');
  const answer=(m,id)=>db.prepare('SELECT * FROM editor_results WHERE org=? AND actor=? AND request=?').get(m.org,m.actor,id);
  const books=new Map();
  for(const grant of allocations){
    requireValue(grant.org&&grant.owner&&!books.has(grant.org)&&Number.isSafeInteger(grant.hold)&&grant.hold>0,'DENIED');
    const init=usageBook(file,{shared,membership:()=>({actor:grant.owner,active:true,canDraft:true,verified:true,org:grant.org,role:'owner'}),receipt:adapter.receipt});
    try{init.open(batch,grant.requests,grant.cap);}finally{init.close();}
    books.set(grant.org,grant.hold);
  }
  function persist(cmd,pin,ctx){
    const {action,request,expected,basis:m,proposal,confirmed,text}=cmd;
    db.exec('BEGIN IMMEDIATE');
    try{
      const signature=digest([pin,action,expected,proposal,confirmed,text]);
      const replay=db.prepare('SELECT * FROM editor_drafts WHERE org=? AND actor=? AND request=?').get(m.org,m.actor,request);
      const current=latest(pin);
      if(replay){
        requireValue(replay.fingerprint===signature,'REQUEST_CONFLICT');
        requireValue(replay.version===current.version,'STALE');
        db.exec('COMMIT');return current;
      }
      requireValue(expected===current.version,'STALE');
      const undo=action==='undo',adopted=action==='adopt';
      requireValue(undo||adopted||action==='save','DENIED');
      if(undo)requireValue(confirmed===true&&current.adopted,'CONFIRM');
      else{
        requireValue(answer(m,proposal)?.pin===pin&&typeof text==='string'&&text.trim()&&
          text.length<=4000&&allowedText(text),'SOURCE');
        if(adopted)requireValue(confirmed===true&&current.proposal===proposal&&current.text===text&&!current.adopted,'CONFIRM');
      }
      const original=JSON.parse(answer(m,undo?current.proposal:proposal).document);
      const editIssues=compareText(original.suggestion,undo?current.text:text);
      // Manual edits remain private. Never adopt a changed numeric claim just
      // because a prior proposal had a valid citation.
      if(changedClaim(original,undo?current.text:text,ctx))editIssues.push('CLAIM_CHANGED');
      if(adopted){
        requireValue(!editIssues.includes('CLAIM_CHANGED'),'CONFIRM');
        verifyLines({...ctx,source:original.source??ctx.source},original.lines);
        requireValue(!editIssues.includes('NUMBERS'),'CONFIRM');
      }
      const doc={version:current.version+1,proposal:undo?current.proposal:proposal,editIssues,
        text:undo?current.text:text,adopted,action,confirmed:confirmed===true,at:Date.now()};
      db.prepare('INSERT INTO editor_drafts VALUES(?,?,?,?,?,?,?)')
        .run(pin,doc.version,m.org,m.actor,request,signature,JSON.stringify(doc));
      db.exec('COMMIT');return doc;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  async function generate(cmd,pin,ctx,meter){
    const {basis:m,request,expected,task}=cmd;
    requireValue(latest(pin).version===expected,'STALE');
    if(adapter.kind==='provider'){
      requireValue(Number.isSafeInteger(adapter.bound)&&adapter.bound>0&&books.get(m.org)>=adapter.bound,'LIMIT');
      adapter.precheck(ctx);
    }
    const ticket=meter.reserve({batch,request,task,version:pin,content:JSON.stringify([ctx,expected]),hold:books.get(m.org)});
    if(!ticket.dispatch){
      const prior=answer(m,request);
      if(ticket.state==='pending'||ticket.state==='unknown')await meter.reconcile(batch,request);
      requireValue(prior?.pin===pin,'PENDING');
      return JSON.parse(prior.document);
    }
    let output;
    const expiry=AbortSignal.timeout(timeout);
    try{
      output=await Promise.race([adapter.generate(ctx,{request,signal:expiry,actor:m.actor,org:m.org,batch,fingerprint:ticket.fingerprint}),
        new Promise((_,reject)=>expiry.addEventListener('abort',()=>reject(Error('UNKNOWN')),{once:true}))]);
    }catch(error){
      meter.unknown(batch,request);
      if(!expiry.aborted)await meter.reconcile(batch,request);
      throw Error('UNKNOWN',{cause:error});
    }
    const settled=await meter.reconcile(batch,request);
    requireValue(settled.state==='completed'||(adapter.kind==='provider'&&settled.state==='observed'),'PENDING');
    const report=check(ctx,output,null);
    // No independent gold is supplied by a model. Require explicit human review.
    requireValue(!report.issues.some(k=>['FORMAT','SOURCE','CONTEXT','COVERAGE','LOGIC','ATOM','ROOT','INCOMPLETE_TREE','CONFLICT_SOURCE'].includes(k)),'FORMAT');
    verifyLines(ctx,output.draft);
    const text=output.draft.map(line=>line.text).join('\n');
    requireValue(text.length<=4000,'FORMAT');
    const result={proposal:request,brief:cmd.brief,source:ctx.source,suggestion:text,lines:output.draft,issues:report.issues,
      review:output.review, facts:output.facts,nodes:output.nodes,roots:output.roots};
    requireValue(latest(pin).version===expected,'STALE');
    db.prepare('INSERT INTO editor_results VALUES(?,?,?,?,?)').run(m.org,m.actor,request,pin,JSON.stringify(result));
    return result;
  }
  async function run(cmd){
    const {basis:m,task,language,request,action}=cmd;
    requireValue(m?.org&&m.actor&&books.has(m.org)&&['owner','admin','hr'].includes(m.role),'DENIED');
    const pin=digest([m,task,language]);
    const ctx=context(cmd,pin,promptEdition==='trial-v3');
    const meter=usageBook(file,{shared,membership:()=>({...m,active:true,verified:true,canDraft:true}),receipt:k=>adapter.receipt(k)});
    try{
      let row;
      if(action==='load')row=latest(pin);
      else if(action==='generate')row={version:cmd.expected,...await generate(cmd,pin,ctx,meter)};
      else row=persist(cmd,pin,ctx);
      const review=row.proposal?answer(m,row.proposal):null;
      const material=review?.pin===pin?JSON.parse(review.document):{};
      const history=db.prepare('SELECT document FROM editor_drafts WHERE pin=? AND version<? ORDER BY version DESC LIMIT 5')
       .all(pin,row.version).map(record=>{
        const {version,proposal,text}=JSON.parse(record.document);
        const original=answer(m,proposal);
        requireValue(original?.pin===pin,'STALE');
        const linked=JSON.parse(original.document);
        return {version,proposal,text,brief:linked.brief,source:linked.source??ctx.source};
       });
      const issues=new Set(row.editIssues??[]);
      if(material.suggestion&&row.text&&changedClaim(material,row.text,ctx))issues.add('CLAIM_CHANGED');
      return {...material,...row,action,request,history,editIssues:[...issues],source:material.source??ctx.source,
        usage:meter.report(batch).mine,mode:adapter.kind};
    }finally{meter.close();}
  }
  return {
    async fetch(url,init){
      if(url!=='https://editor.invalid/internal/materials'||init?.method!=='POST')return Response.json({}, {status:404});
      try{return Response.json(await run(JSON.parse(init.body)),{headers:{'Cache-Control':'private, no-store'}});}
      catch(error){return Response.json({unavailable:true},{status:status[error.message]??503});}
    },
    // Internal-only receipt repair. The caller supplies no price or budget adjustment.
    async reconcile({org,actor,request}){
      requireValue(books.has(org)&&actor,'DENIED');
      const meter=usageBook(file,{shared,membership:()=>({org,actor,role:'hr',active:true,canDraft:true,verified:true}),receipt:k=>adapter.receipt(k)});
      try{return await meter.reconcile(batch,request);}finally{meter.close();}
    },
    close:()=>db.close()
  };
}
