// Server-only. Neither identity, consent, sources, original answer nor approval
// records come from the command. A saved material is never a live job update.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {confirmBaseline,assertCurrent,examine,adopt,suggest} from './baseline.mjs';
const ensure=(ok,code)=>{if(!ok)throw Error(code);};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function draftService(file,authority,adapter){
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS hiring_materials(
 org TEXT, actor TEXT, job TEXT, task TEXT, pin TEXT, version INTEGER,
 request TEXT NOT NULL, fingerprint TEXT NOT NULL, source TEXT NOT NULL,
 suggestion TEXT NOT NULL, edited TEXT NOT NULL, private_draft TEXT NOT NULL,
 model TEXT NOT NULL, approved_at INTEGER NOT NULL, signoff TEXT NOT NULL,
 PRIMARY KEY(org,actor,job,task,pin,version), UNIQUE(org,actor,request));`);
 const current=db.prepare('SELECT version,private_draft AS text FROM hiring_materials WHERE org=? AND actor=? AND job=? AND task=? AND pin=? ORDER BY version DESC LIMIT 1');
 const seen=db.prepare('SELECT fingerprint,version,private_draft AS text FROM hiring_materials WHERE org=? AND actor=? AND request=?');
 function resolve(job,revision,checks){
  const m=authority.membership();
  ensure(m?.active&&m.verified&&m.canDraft,'DENIED');
  const item=authority.resolve(m.org,job);
  ensure(item&&item.revision===revision,'STALE');
  // Reads rehydrate an existing record. Saving separately requires explicit confirmations.
  const basis=confirmBaseline(authority,job,revision,checks??item.conditions.map(()=>true));
  const scope=[basis.org,basis.actor,basis.job,basis.context.task,digest([basis.revision,basis.record,basis.consent])];
  return {basis,scope};
 }
 function read({job,revision}){
  const {basis,scope}=resolve(job,revision);
  const row=current.get(...scope);
  assertCurrent(authority,basis);
  return row?{...row}:{version:0,text:null};
 }
 function save(cmd){
  ensure(cmd?.manual===true&&cmd.confirmSave===true&&Array.isArray(cmd.confirmed),'CONFIRM');
  ensure(Number.isSafeInteger(cmd.expected)&&cmd.expected>=0,'VERSION');
  ensure(typeof cmd.request==='string'&&/^[a-z0-9-]{1,80}$/i.test(cmd.request),'REQUEST');
  db.exec('BEGIN IMMEDIATE');
  try{
   const {basis,scope}=resolve(cmd.job,cmd.revision,cmd.confirmed);
   const fingerprint=digest([scope,cmd.expected,cmd.model,cmd.text]);
   const prior=seen.get(basis.org,basis.actor,cmd.request);
   const row=current.get(...scope);
   if(prior){
    ensure(prior.fingerprint===fingerprint,'REQUEST_CONFLICT');
    ensure(row?.version===prior.version,'STALE');
   }else{
    ensure(cmd.expected===(row?.version??0),'STALE');
    const proposal=suggest(authority,basis,adapter,cmd.model);
    const staged=adopt(authority,examine(authority,basis,cmd.text),cmd.text,cmd.manual);
    assertCurrent(authority,basis);
    db.prepare('INSERT INTO hiring_materials VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(...scope,cmd.expected+1,cmd.request,fingerprint,basis.record,JSON.stringify(proposal.result),
       cmd.text,staged.text,cmd.model,Date.now(),JSON.stringify({checks:cmd.confirmed,manual:true,confirmSave:true}));
   }
   const result=current.get(...scope);
   assertCurrent(authority,basis);
   db.exec('COMMIT');
   return {...result,replay:!!prior};
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {read,save,close:()=>db.close()};
}
