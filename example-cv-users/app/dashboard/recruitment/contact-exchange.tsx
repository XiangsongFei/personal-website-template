'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {uuid} from '../../../lib/business/protocol.mjs';
import {useText} from '../talent/shared';

type Exchange={canRenew?:boolean;intent?:string;jobs?:{id:string;title:string}[];jobTitle?:string;state:string;id:string;revision:number;until?:string;deadline?:string;address?:string;stale?:boolean;remaining?:number;choices?:{id:number;label:string}[];selectedLabel?:string};
const states:Record<string,[string,string]>={
 accepted:['已接受意向，邮箱仍为私人','Accepted. Email remains private.'],waiting:['等待个人授权','Awaiting permission'],agreed:['选择一个邮箱','Choose one address'],
 chosen:['等待个人确认','Confirm your choice'],confirming:['等待企业确认','Waiting for the employer'],shared:['限时展示中','Shared temporarily'],expired:['已过期','Expired'],withdrawn:['已撤回','Withdrawn'],closed:['授权已失效','Access ended'],stopped:['已停止展示','Sharing stopped'],declined:['已拒绝','Declined']
};
export function ContactExchange({scope,intent,record,person,onRenew,draftJob,onJobChange}:{draftJob?:string;onJobChange?:(job:string)=>void;onRenew:()=>void;scope:string;intent:string;record:string;person:boolean}){
 const t=useText(),[data,set]=useState<Exchange>(),[error,fail]=useState(false),[busy,lock]=useState(false);
 // Only restore an identifier present in the latest eligible job list.
 const job=data?.state==='accepted'&&!person&&data.jobs?.some(item=>item.id===draftJob)?draftJob:'';
 const current=useRef(record);
 const serial=useRef(0),pending=useRef(false),reading=useRef<number|null>(null);
 const renew=useRef(onRenew);
 useEffect(()=>{renew.current=onRenew;},[onRenew]);
 const load=useCallback(async(action='read',revision=0,choice?:number,selectedJob?:string)=>{
  // Never supersede a valid slow read on the next periodic tick. Focus,
  // visibility, offline, expiry and writes explicitly invalidate its epoch.
  if(pending.current||(action==='read'&&reading.current===serial.current))return;
  const write=action!=='read',stamp=++serial.current;
  if(!write)reading.current=stamp;
  if(write){pending.current=true;lock(true);set(undefined);}
  const begin=performance.now();
  try{
   const r=await fetch('/api/contact-exchange',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
    headers:{'Content-Type':'application/json','X-Workspace-Draft-Scope':scope},signal:AbortSignal.timeout(5500),
    body:JSON.stringify({intent,record:write?current.current:record,revision,action,choice,job:selectedJob})});
   if(r.status===409&&!write&&stamp===serial.current){set(undefined);fail(true);return;}
   if(!r.ok)throw Error('unavailable');
   const next=await r.json() as Exchange;
   if(action==='renew'&&uuid(next.id)&&next.id!==record&&next.state==='waiting'&&!next.stale&&!next.address){
    if(stamp===serial.current)renew.current();
    return;
   }
   if((next.id!==record&&!(record===intent&&next.intent===intent&&uuid(next.id)))||!Object.hasOwn(states,next.state)||next.stale)throw Error('changed');
   if(next.address&&(next.state!=='shared'||!Number.isFinite(next.remaining)||Number(next.remaining)<=performance.now()-begin))throw Error('expired');
   if(stamp===serial.current&&!document.hidden){current.current=next.id;set({...next,remaining:Math.max(0,(next.remaining??0)-(performance.now()-begin))});fail(false);}
  }catch{if(stamp===serial.current){set(undefined);fail(true);}}
  finally{if(reading.current===stamp)reading.current=null;if(write){pending.current=false;lock(false);}}
 },[scope,intent,record]);
 useEffect(()=>{
  const refresh=()=>{
   serial.current++;set(undefined);
   if(!document.hidden&&navigator.onLine)void load();else fail(true);
  };
  const events=['focus','pageshow','online','offline'];
  const id=setInterval(()=>{if(!document.hidden&&navigator.onLine)void load();},2500);
  for(const event of events)window.addEventListener(event,refresh);
  document.addEventListener('visibilitychange',refresh);
  const first=setTimeout(refresh,0);
  const invalidate=()=>{serial.current++;};
  return ()=>{invalidate();clearTimeout(first);clearInterval(id);document.removeEventListener('visibilitychange',refresh);for(const event of events)window.removeEventListener(event,refresh);};
 },[load]);
 useEffect(()=>{
  if(!data?.remaining)return;
  const timer=setTimeout(()=>{serial.current++;set(undefined);void load();},data.remaining);
  return ()=>clearTimeout(timer);
 },[data,load]);
 if(!data)return error?<button type="button" onClick={()=>{onRenew();void load()}}>{t('状态已变化，请重新核对','Recheck contact status')}</button>:<p>{t('正在核对…','Checking…')}</p>;
 const {state,revision}=data;
 const selecting=person&&(state==='agreed'||state==='chosen');
 const choices=Array.isArray(data.choices)&&data.choices.every(x=>x&&Number.isSafeInteger(x.id)&&typeof x.label==='string'&&x.label.trim())
  &&new Set(data.choices.map(x=>x.id)).size===data.choices.length?data.choices:undefined;
 const picked=state==='chosen'&&choices?.find(x=>x.label===data.selectedLabel);
 const act=(action:string,title:string,choice?:number)=><button key={choice??action} type="button" disabled={busy} onClick={()=>void load(action,revision,choice,action==='request'&&data.jobs?job:undefined)}>{title}</button>;
 return <div data-exchange={state}>
 <h3>{t(...states[state])}</h3>
 <p>{t('申请等待 72 小时。双方确认后展示一个邮箱 24 小时。平台无法收回已保存的副本。','Requests last 72 hours. One address is shared for 24 hours after both confirm. Saved copies cannot be recalled.')}</p>
 {(data.until||data.deadline)&&<p>{t('截止','Until')} {new Date((data.until||data.deadline)!).toLocaleString()}</p>}
 {state==='shared'&&data.address&&<strong>{data.address}</strong>}
 <div className="s8-row">
 {data.jobTitle&&<strong>{t('岗位','Role')} · {data.jobTitle}</strong>}
 {state==='accepted'&&!person&&data.jobs&&(data.jobs.length?
 <select aria-label={t('联系岗位','Contact role')} value={job} onChange={e=>onJobChange?.(e.target.value)}>
  <option value="">{t('请选择已有岗位','Select an existing role')}</option>
  {data.jobs.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
 </select>:<p>{t('暂无可关联的岗位。','No role available to link.')}</p>)}
 {state==='accepted'&&!person&&(!data.jobs||data.jobs.some(x=>x.id===job))&&act('request',t('申请进一步联系','Request contact'))}
 {state==='waiting'&&person&&act('agree',t('同意选择邮箱','Choose an address'))}
 {selecting&&(!choices||(state==='chosen'&&!picked))&&<>
 <p role="alert">{t('无法核实可用邮箱，请重新读取。','Available addresses could not be verified. Reload and try again.')}</p>
 {act('read',t('重新读取','Reload addresses'))}</>}
 {selecting&&choices?.length===0&&state==='agreed'&&<><p role="status">{t('当前没有可用邮箱，无法继续确认。你可以拒绝本次申请。','No address is available for confirmation. You can decline this request.')}</p>{act('read',t('重新读取','Reload addresses'))}</>}
 {selecting&&choices?.map(item=>act('choose',item.label,item.id))}
 {person&&picked&&<><strong>{picked.label}</strong>{act('confirm',t('确认所选邮箱','Confirm address'))}</>}
 {(state==='expired'||(state==='closed'&&data.canRenew===true))&&!person&&act('renew',t('重新申请联系','Request contact again'))}
  {state==='confirming'&&!person&&act('approve',t('确认仅用于本岗位','Confirm for this job only'))}
 {['confirming','shared'].includes(state)&&person&&act('edit',t('停止并改选邮箱','Stop and change address'))}
 {['waiting','agreed','chosen','confirming'].includes(state)&&act(person?'decline':'withdraw',person?t('拒绝','Decline'):t('撤回申请','Withdraw'))}
 {state==='shared'&&act('stop',t('停止展示','Stop sharing'))}
 </div></div>;
}
