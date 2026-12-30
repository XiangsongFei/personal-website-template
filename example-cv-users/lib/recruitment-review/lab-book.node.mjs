import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const enforce=(ok,reason)=>{if(!ok)throw Error(reason);};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function batchBook(file){
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS p1111(
 seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, stamp TEXT NOT NULL,
 fingerprint TEXT NOT NULL, hold INTEGER NOT NULL, state TEXT NOT NULL,
 receipt TEXT, CHECK(seq BETWEEN 1 AND 100), CHECK(hold>=0));`);
 const read=()=>db.prepare('SELECT * FROM p1111 ORDER BY seq').all();
 function totals(){
  const rows=read(),spent=rows.reduce((a,b)=>a+b.hold,0);
  enforce(rows.every((x,i)=>x.seq===i+1&&Number.isSafeInteger(x.hold))&&rows.length<=100&&spent<=3000000000,'LEDGER');
  return {calls:rows.length,reserved:spent,stopped:rows.some(r=>r.state!=='recorded')};
 }
 function reserve(id,request,hold){
  enforce(typeof id==='string'&&/^[a-z0-9.-]{1,80}$/i.test(id)&&Number.isSafeInteger(hold)&&hold>0,'INPUT');
  db.exec('BEGIN IMMEDIATE');
  try{
   const t=totals(),fingerprint=hash(request);
   const prior=db.prepare('SELECT fingerprint FROM p1111 WHERE id=?').get(id);
   if(prior)throw Error(prior.fingerprint===fingerprint?'DUPLICATE':'REQUEST_CONFLICT');
   enforce(!t.stopped&&t.calls<100&&t.reserved+hold<=3000000000,'STOP');
   db.prepare("INSERT INTO p1111 VALUES(?,?,?,?,?,'pending',NULL)").run(t.calls+1,id,new Date().toISOString(),fingerprint,hold);
   db.exec('COMMIT');return t.calls+1;
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function finish(seq,receipt){
  const r=db.prepare('SELECT hold FROM p1111 WHERE seq=? AND state=?').get(seq,'pending');
  enforce(r&&receipt.index===seq,'MISMATCH');
  const ok=receipt.status==='recorded'&&receipt.http===200&&Number.isSafeInteger(receipt.estimated)&&receipt.estimated>=0&&receipt.estimated<=r.hold;
  enforce(db.prepare("UPDATE p1111 SET state=?,receipt=? WHERE seq=? AND state='pending'").run(ok?'recorded':'held',JSON.stringify(receipt),seq).changes===1,'SETTLE');
  if(!ok)throw Error('HELD');
 }
 return {read,totals,reserve,finish,close:()=>db.close()};
}
