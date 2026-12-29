// Local-only, source-preserving job drafts. No model, contact or publication operation.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {groupJob} from '../recruitment-ai/lanes.mjs';
const check=(ok,key)=>{if(!ok)throw Error(key);};
const fingerprint=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function sourceDrafts(file,authority){
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS custom_job_material(
 org TEXT,actor TEXT,version INTEGER,request TEXT,signature TEXT,body TEXT,
 PRIMARY KEY(org,actor,version), UNIQUE(org,actor,request));`);
 function scope(){
  const m=authority.membership();
  check(m?.active===true&&m.verified===true&&m.canDraft===true&&m.actor&&m.org&&m.organization===m.org&&
   ['hr','admin','owner'].includes(m.role)&&m.stages?.includes(9),'DENIED');
  return [m.org,m.actor];
 }
 function inspect({source,language}){
  scope();
  check(typeof source==='string'&&source.trim().length>0&&source.length<=4000&&['zh','en'].includes(language),'INPUT');
  const revision='local-'+fingerprint([source,language]).slice(0,20);
  const {sources}=groupJob(authority,source,language,revision);
  check(sources.length>0&&sources.every(s=>source.slice(s.start,s.end)===s.text),'SOURCE');
  return {revision,source,language,sources,suggestion:sources.map(s=>s.text).join('\n')};
 }
 function read(){
  const r=db.prepare('SELECT version,body FROM custom_job_material WHERE org=? AND actor=? ORDER BY version DESC LIMIT 1').get(...scope());
  return r?{version:r.version,...JSON.parse(r.body)}:{version:0};
 }
 function save(cmd){
  const ids=scope();
  check(cmd.confirmed===true&&cmd.adopted===true&&Number.isSafeInteger(cmd.expected)&&cmd.expected>=0,'CONFIRM');
  check(typeof cmd.request==='string'&&/^[a-z0-9-]{1,80}$/i.test(cmd.request),'REQUEST');
  const record=inspect(cmd);
  check(cmd.revision===record.revision,'STALE');
  // Custom sources have no organization-approved wording alternatives.
  // Only paragraph spacing is editable here. Fact edits require a new source review.
  check(typeof cmd.edited==='string'&&cmd.edited.length<=6000&&cmd.edited.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).join('\n')===record.suggestion,'HOLD');
  const body=JSON.stringify({...record,edited:cmd.edited,privateDraft:cmd.edited,published:false});
  const signature=fingerprint([ids,cmd.expected,body]);
  db.exec('BEGIN IMMEDIATE');
  try{
   const prev=db.prepare('SELECT signature,version FROM custom_job_material WHERE org=? AND actor=? AND request=?').get(...ids,cmd.request);
   const v=read().version;
   if(prev){check(prev.signature===signature,'REQUEST_CONFLICT');check(prev.version===v,'STALE');}
   else{
    check(v===cmd.expected&&fingerprint(scope())===fingerprint(ids),'STALE');
    db.prepare('INSERT INTO custom_job_material VALUES(?,?,?,?,?,?)').run(...ids,v+1,cmd.request,signature,body);
   }
   const next=read();
   db.exec('COMMIT');return next;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {read,save,inspect,close:()=>db.close()};
}
