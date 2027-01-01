// Offline, integer nano-USD. Instantiate on the server with a trusted membership
// resolver and a final receipt reader; neither is supplied by the browser.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {tasks} from '../recruitment-prompts/instructions.mjs';
const valid=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_.-]{0,99}$/iu.test(s);
const int=n=>Number.isSafeInteger(n)&&n>=0;
const digest=s=>createHash('sha256').update(s).digest('hex');
export function usageBook(file,{membership,receipt,shared}){
 if(shared!==undefined&&(!shared||!int(shared.calls)||!int(shared.occupied)||
    shared.calls>100||shared.occupied>3_000_000_000))throw Error('BUDGET');
 if(typeof membership!=='function'||typeof receipt!=='function')throw Error('CONFIG');
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS enterprise_carry(
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),batch TEXT NOT NULL,calls INTEGER NOT NULL,occupied INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS enterprise_budget(
 org TEXT,batch TEXT,requests INTEGER NOT NULL,cap INTEGER NOT NULL,PRIMARY KEY(org,batch));
 CREATE TABLE IF NOT EXISTS enterprise_usage(
 org TEXT,batch TEXT,request TEXT,actor TEXT,task TEXT,fingerprint TEXT,hold INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending',billed INTEGER,receipt TEXT,created INTEGER,
 PRIMARY KEY(org,batch,request),UNIQUE(receipt),
 FOREIGN KEY(org,batch) REFERENCES enterprise_budget(org,batch));`);
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const value=fn();db.exec('COMMIT');return value;}
  catch(e){db.exec('ROLLBACK');throw e;}
 }
 function scope(){
  const m=membership();
  if(!m?.active||!m.verified||!m.canDraft||!valid(m.org)||!valid(m.actor)||!['owner','admin','hr'].includes(m.role))throw Error('DENIED');
  return m;
 }
 const budget=db.prepare('SELECT * FROM enterprise_budget WHERE org=? AND batch=?');
 const entry=db.prepare('SELECT * FROM enterprise_usage WHERE org=? AND batch=? AND request=?');
 const summary=db.prepare(`SELECT count(*) AS calls,coalesce(sum(coalesce(billed,hold)),0) AS occupied,
   coalesce(sum(billed),0) AS settled,coalesce(sum(CASE WHEN billed IS NULL THEN hold ELSE 0 END),0) AS outstanding
   FROM enterprise_usage WHERE org=? AND batch=? AND (? IS NULL OR actor=?)`);
 function open(batch,requests,cap){
  const {org,role}=scope();
  if(role!=='owner'||!valid(batch)||!int(requests)||!int(cap)||!cap||!requests)throw Error('BUDGET');
  return transaction(()=>{
   db.prepare('INSERT INTO enterprise_budget VALUES(?,?,?,?) ON CONFLICT DO NOTHING').run(org,batch,requests,cap);
   const b=budget.get(org,batch);if(b.requests!==requests||b.cap!==cap)throw Error('BATCH_CONFLICT');
  });
 }
 function reserve({batch,request,task,version,content,hold}){
  const {org,actor}=scope();
  if(!valid(batch)||!valid(request)||!Object.hasOwn(tasks,task)||!valid(version)||typeof content!=='string'||!content.trim()||!int(hold)||!hold)throw Error('INVALID');
  const hash=digest(JSON.stringify([org,batch,actor,task,version,content,hold]));
  return transaction(()=>{
   // The provider trial has one previously reconciled opening balance.
   // Pin it before dispatch and never silently reopen a spent trial on restart.
   if(shared)db.prepare('INSERT INTO enterprise_carry VALUES(1,?,?,?) ON CONFLICT DO NOTHING')
     .run(batch,shared.calls,shared.occupied);
   const opening=db.prepare('SELECT * FROM enterprise_carry WHERE singleton=1').get();
   if(opening&&(!shared||opening.batch!==batch||opening.calls!==shared.calls||
      opening.occupied!==shared.occupied))throw Error('BATCH_CONFLICT');
   const prev=entry.get(org,batch,request);
   if(prev){
    if(prev.fingerprint!==hash)throw Error('REQUEST_CONFLICT');
    return {dispatch:false,state:prev.state,fingerprint:prev.fingerprint};
   }
   if(opening){
    const total=db.prepare('SELECT count(*) AS calls,coalesce(sum(coalesce(billed,hold)),0) AS occupied FROM enterprise_usage').get();
    if(total.calls>=100-opening.calls||hold>3_000_000_000-opening.occupied-total.occupied)throw Error('LIMIT');
   }
   const b=budget.get(org,batch),s=summary.get(org,batch,null,null);
   if(!b||s.calls>=b.requests||hold>b.cap-s.occupied)throw Error('LIMIT');
   db.prepare('INSERT INTO enterprise_usage(org,batch,request,actor,task,fingerprint,hold,created) VALUES(?,?,?,?,?,?,?,?)')
     .run(org,batch,request,actor,task,hash,hold,Date.now());
   return {dispatch:true,state:'pending',fingerprint:hash};
  });
 }
 function unknown(batch,request){
  const {org,actor}=scope();
  db.prepare("UPDATE enterprise_usage SET state='unknown' WHERE org=? AND batch=? AND request=? AND actor=? AND billed IS NULL").run(org,batch,request,actor);
 }
 async function reconcile(batch,request){
  const {org,actor}=scope(),row=entry.get(org,batch,request);
  if(!row||row.actor!==actor)throw Error('DENIED');
  if(row.billed!==null)return {state:row.state,amount:row.billed};
  // The active workspace can change while the receipt is in flight.
  const holdOriginal=()=>db.prepare(`UPDATE enterprise_usage SET state='unknown'
   WHERE org=? AND batch=? AND request=? AND actor=? AND fingerprint=? AND billed IS NULL`)
   .run(org,batch,request,actor,row.fingerprint);
  let record;
  try{record=await receipt({org,batch,request,actor,fingerprint:row.fingerprint});}
  catch(error){holdOriginal();throw error;}
  const current=scope();if(current.org!==org||current.actor!==actor)throw Error('DENIED');
  if(shared&&record?.observed===true&&record.final===false&&record.org===org&&record.batch===batch&&
     record.actor===actor&&record.request===request&&record.fingerprint===row.fingerprint){
   db.prepare("UPDATE enterprise_usage SET state='observed' WHERE org=? AND batch=? AND request=? AND billed IS NULL").run(org,batch,request);
   return {state:'observed'};
  }
  if(!record||!record.final){holdOriginal();return {state:'unknown'};}
  if(record.final!==true||!valid(record.id)||record.org!==org||record.actor!==actor||record.batch!==batch||record.request!==request||
   record.fingerprint!==row.fingerprint||!int(record.amount)||record.amount>row.hold||!['completed','failed'].includes(record.state)){
   holdOriginal();throw Error('RECEIPT_MISMATCH');
  }
  return transaction(()=>{
   // The provider trial has one previously reconciled opening balance.
   // Pin it before dispatch and never silently reopen a spent trial on restart.
   if(shared)db.prepare('INSERT INTO enterprise_carry VALUES(1,?,?,?) ON CONFLICT DO NOTHING')
     .run(batch,shared.calls,shared.occupied);
   const opening=db.prepare('SELECT * FROM enterprise_carry WHERE singleton=1').get();
   if(opening&&(!shared||opening.batch!==batch||opening.calls!==shared.calls||
      opening.occupied!==shared.occupied))throw Error('BATCH_CONFLICT');
   const prev=entry.get(org,batch,request);
   if(prev.billed!==null){
    if(prev.receipt!==record.id||prev.billed!==record.amount||prev.state!==record.state)throw Error('RECEIPT_CONFLICT');
    return {state:prev.state,amount:prev.billed};
   }
   db.prepare('UPDATE enterprise_usage SET state=?,billed=?,receipt=? WHERE org=? AND batch=? AND request=?')
    .run(record.state,record.amount,record.id,org,batch,request);
   return {state:record.state,amount:record.amount};
  });
 }
 function report(batch){
  const {org,actor,role}=scope(),b=budget.get(org,batch);if(!b)throw Error('NO_BATCH');
  const mine=summary.get(org,batch,actor,actor),team=summary.get(org,batch,null,null);
  return {batch,mine,...(role==='hr'?{}:{team,requests:b.requests,cap:b.cap,remaining:b.cap-team.occupied,requestsLeft:b.requests-team.calls})};
 }
 return {open,reserve,unknown,reconcile,report,close:()=>db.close()};
}
