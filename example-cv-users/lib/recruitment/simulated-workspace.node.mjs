import {simulatedPlan} from './simulated-plan.node.mjs';
import {usageBook} from '../recruitment-review/usage.node.mjs';
import {randomUUID} from 'node:crypto';
const day=86400000,org='vista-demo';
const allowed=(condition)=>{if(!condition)throw Error('DENIED');};
// Deliberately local, no integration with a real organization, mailbox or payment.
export function companyLab(){
 let now=Date.UTC(2026,11,30),status='new',expires=0,report='none',member='absent',lastSpend=null,actor='owner',busy=false;
 const audit=[];
 const active=()=>status==='approved'&&expires>now&&report!=='suspended';
 const memberRole=()=>actor==='owner'?'owner':actor==='member'?member:'none';
 const membership=()=>({org,actor,verified:active(),active:active(),canDraft:true,role:memberRole()});
 const plans=simulatedPlan(':memory:',{clock:()=>now,company:id=>({id,simulation:true,approved:active(),expires}),
  operator:()=>({actor:'ops',active:true,role:'operator',expires:now+day,organizations:[org]})});
 const usage=usageBook(':memory:',{membership,receipt:async x=>({...x,id:randomUUID(),amount:1,final:true,state:'completed'})});
 let initialized=false;
 function info(){
  const p=plans.report(org);
  return {simulation:true,now,status:status==='approved'&&expires<=now?'expired':status,expires,member,report,seq:audit.length,
    plan:p.current?.state??'none',recruiting:p.available,trialUsed:p.trialUsed,
    ai:!initialized||!active()?null:{...usage.report('demo'),perspective:'owner'},events:audit.map(x=>({...x}))};
 }
 async function run(who,action,expected){
  allowed(!busy&&['owner','member','ops'].includes(who)&&expected===audit.length);
  busy=true;actor=who;
  let personal=null;
  try{
   const owner=who==='owner',ops=who==='ops',p=plans.report(org),current=p.current;
   const change=(op,ref,units=0)=>{
    const request=randomUUID();
    plans.change({org,expected:p.seq,request,action:op,ref,units});return request;
   };
   switch(action){
    case 'apply':allowed(owner&&(!active()&&report!=='suspended')&&status!=='pending');status='pending';break;
    case 'approve':case 'reject':
     allowed(ops&&status==='pending');status=action==='approve'?'approved':'rejected';expires=status==='approved'?now+30*day:0;break;
    case 'join':allowed(owner&&active()&&member==='absent');member='viewer';break;
    case 'assign':allowed(owner&&active()&&member==='viewer');member='hr';break;
    case 'leave':allowed(who==='member'&&member!=='absent');member='absent';break;
    case 'trial':case 'standard':allowed(ops&&active());change('grant',action);lastSpend=null;break;
    case 'pause':case 'resume':allowed(ops&&current);change(action,current.id);break;
    case 'spend':allowed(active()&&['owner','hr'].includes(memberRole())&&p.available>0);lastSpend=change('use',current.id,1);break;
    case 'return':allowed(ops&&active()&&lastSpend);change('return',lastSpend);lastSpend=null;break;
    case 'ai':{
     allowed(active()&&['owner','hr'].includes(memberRole())&&current?.state==='active');
     if(!initialized){allowed(owner);usage.open('demo',10,10);initialized=true;}
     const request=randomUUID();
     usage.reserve({batch:'demo',request,task:'JD_GENERATE',hold:1,version:'lab1',content:'synthetic'});
     await usage.reconcile('demo',request);break;
    }
    case 'report':allowed(!ops&&memberRole()!=='absent'&&report==='none');report='pending';break;
    case 'suspend':allowed(ops&&report==='pending');report='suspended';break;
    case 'clear':allowed(ops&&report!=='none');report='none';break;
    case 'week':case 'month':allowed(ops);now+=(action==='week'?7:31)*day;break;
    default:throw Error('UNKNOWN_ACTION');
   }
   // The console retains the owner summary, but labels the acting member's
   // own usage independently. Never expose this console as a member API.
   if(initialized&&active()&&memberRole()==='hr')personal=usage.report('demo').mine;
   audit.push({seq:audit.length+1,who,action,now});
  }finally{actor='owner';busy=false;}
  const result=info();
  if(personal)result.ai={...result.ai,mine:personal,perspective:who};
  return result;
 }
 return {run,info,close:()=>{plans.close();usage.close();}};
}
