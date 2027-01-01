import {context,changedClaim,draftTransition,reviewedOutput,status,requireValue} from './workspace-core.mjs';
// Private service-binding implementation. The trusted application gateway alone
// resolves identity, the employer's job and the current authorised projection.
// No public listener, provider, token, allowance or publication action by default.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { usageBook } from './usage.node.mjs';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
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
      const prior=answer(m,action==='undo'?current.proposal:proposal);
      requireValue(prior?.pin===pin,action==='undo'?'CONFIRM':'SOURCE');
      const doc=draftTransition(cmd,current,JSON.parse(prior.document),ctx);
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
      const reason=adapter.failure?.({org:m.org,actor:m.actor,batch,request,fingerprint:ticket.fingerprint});
      if(reason)throw Error(reason);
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
      if(['OUTPUT_TRUNCATED','NO_USABLE_OUTPUT'].includes(error.message))throw error;
      throw Error('UNKNOWN',{cause:error});
    }
    const settled=await meter.reconcile(batch,request);
    requireValue(settled.state==='completed'||(adapter.kind==='provider'&&settled.state==='observed'),'PENDING');
    const result=reviewedOutput(ctx,output,cmd);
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
        return {version,proposal,text,brief:linked.brief,replaceField:linked.replaceField,source:linked.source??ctx.source};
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
      catch(error){
        if(['OUTPUT_TRUNCATED','NO_USABLE_OUTPUT'].includes(error.message))return Response.json({unavailable:true,code:error.message,retry:false},{status:422,headers:{'Cache-Control':'no-store'}});
        return Response.json({unavailable:true},{status:status[error.message]??503});}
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
