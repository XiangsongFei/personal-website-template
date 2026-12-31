// Deliberately isolated: no billing identifiers, provider or live entitlement writer.
import {DatabaseSync} from 'node:sqlite';
const plans=Object.freeze({trial:{units:10,days:7},standard:{units:50,days:30}});
const valid=s=>typeof s==='string'&&/^[a-z0-9-]{1,64}$/iu.test(s);
const requireThat=(ok,code)=>{if(!ok)throw Error(code);};
export function simulatedPlan(file,{operator,company,clock}){
 const db=new DatabaseSync(file);
 db.exec(`PRAGMA busy_timeout=4000;
 CREATE TABLE IF NOT EXISTS plan_simulation(
 org TEXT, seq INTEGER, request TEXT, actor TEXT, action TEXT, ref TEXT, units INTEGER,
 stamp INTEGER, detail TEXT, PRIMARY KEY(org,seq),UNIQUE(org,request));`);
 const list=db.prepare('SELECT * FROM plan_simulation WHERE org=? ORDER BY seq');
 function view(org,at){
  let current=null,trial=false,seq=0,stamp=0;
  const spent=new Map();
  for(const row of list.all(org)){
   seq=row.seq;stamp=row.stamp;
   if(row.action==='grant'){
    trial=trial||row.ref==='trial';
    current={id:row.request,plan:row.ref,remaining:row.units,expires:row.stamp+plans[row.ref].days*86400000,state:'active'};
    spent.clear();
   }else if(row.action==='use'){
    spent.set(row.request,row.units);current.remaining-=row.units;
   }else if(row.action==='return'){
    current.remaining+=row.units;spent.delete(row.ref);
   }else if(row.action==='pause')current.state='paused';
   else if(row.action==='resume')current.state='active';
   else if(row.action==='cancel')current.state='cancelled';
  }
  requireThat(at>=stamp,'CLOCK');
  if(current&&current.state!=='cancelled'&&current.expires<=at)current.state='expired';
  return {seq,current,trial,spent};
 }
 function access(org,write){
  const m=operator(),c=company(org),now=clock();
  requireThat(Number.isSafeInteger(now)&&now>0,'CLOCK');
  requireThat(valid(org)&&valid(m?.actor)&&m.active===true&&m.expires>now&&
   (m.role==='operator'||(!write&&m.role==='auditor'))&&m.organizations.includes(org),'DENIED');
  requireThat(c?.id===org&&c.simulation===true,'SYNTHETIC_ONLY');
  return {actor:m.actor,c,now};
 }
 // Reuse the length-delimited request namespace of earlier HR simulations.
 // Only active, unreturned uses in this grant count towards the member cap.
 function memberBalance(spent,member){
  if(member===undefined)return Infinity;
  requireThat(typeof member.actor==='string'&&valid(member.actor)&&
   Number.isSafeInteger(member.limit)&&member.limit>=0,'MEMBER_LIMIT');
  const prefix=member.actor.length+'-'+member.actor+'-';
  let remaining=member.limit;
  for(const [key,units] of spent)if(key.startsWith(prefix))remaining-=units;
  return Math.max(0,remaining);
 }
 function report(org,member){
  const {now,c}=access(org,false);
  const {seq,current,trial,spent}=view(org,now);
  const available=current?.state==='active'&&c.approved&&c.expires>now?current.remaining:0;
  return {simulation:true,seq,current,available:Math.min(available,memberBalance(spent,member)),trialUsed:trial};
 }
 function change({org,expected,request,action,ref,units=0},member){
  db.exec('BEGIN IMMEDIATE');
  try{
   const {actor,now,c}=access(org,true);
   requireThat(valid(request)&&valid(ref)&&Number.isSafeInteger(units)&&units>=0&&Number.isSafeInteger(expected),'INPUT');
   const detail=JSON.stringify([actor,expected,action,ref,units]);
   const prior=db.prepare('SELECT detail,seq FROM plan_simulation WHERE org=? AND request=?').get(org,request);
   if(prior){
    requireThat(prior.detail===detail,'REQUEST_CONFLICT');
    db.exec('COMMIT');return {seq:prior.seq,replay:true};
   }
   const {seq,current,spent,trial}=view(org,now);
   requireThat(seq===expected,'STALE');
   const active=current?.state==='active',paused=current?.state==='paused';
   let delta=0;
   if(action==='grant'||action==='use'||action==='resume')requireThat(c.approved===true&&c.expires>now,'INACTIVE');
   switch(action){
    case 'grant':
     requireThat(Object.hasOwn(plans,ref)&&!active&&!paused&&!units,'PLAN');
     requireThat(ref!=='trial'||!trial,'TRIAL_USED');
     delta=plans[ref].units;break;
    case 'use':
     requireThat(active&&ref===current.id&&units>0&&units<=current.remaining,'LIMIT');
     // The check and debit share the same BEGIN IMMEDIATE transaction.
     requireThat(units<=memberBalance(spent,member),'MEMBER_LIMIT');
     delta=units;break;
    case 'return':
     requireThat(active&&spent.has(ref)&&!units,'NO_USE');
     delta=spent.get(ref);break;
    case 'pause':requireThat(active&&ref===current.id&&!units,'NO_PLAN');break;
    case 'resume':requireThat(paused&&ref===current.id&&!units,'NO_PLAN');break;
    case 'cancel':requireThat((active||paused)&&ref===current.id&&!units,'NO_PLAN');break;
    default:throw Error('ACTION');
   }
   db.prepare('INSERT INTO plan_simulation VALUES(?,?,?,?,?,?,?,?,?)').run(org,seq+1,request,actor,action,ref,delta,now,detail);
   db.exec('COMMIT');return {seq:seq+1,replay:false};
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 return {report,change,audit(org){access(org,false);return list.all(org);},close:()=>db.close()};
}
