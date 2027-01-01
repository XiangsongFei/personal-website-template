import {deny,exact,uuid} from '../business/protocol.mjs';
import {ordinaryLabel} from './address-lifecycle.ts';
export const lifecycleActions=['release-info','release','cancel'] as const;
export type LifecycleAction=typeof lifecycleActions[number];
export function isLifecycle(action:unknown):action is LifecycleAction{
  return lifecycleActions.includes(action as LifecycleAction);
}
export type ReleaseStatus={state:'held'|'published'|'withdrawn'|'recovering'|'review'|'frozen';
  slug:string;version:string;revision:number;remaining:number;until:number|null};
export type ReleaseChoice={requestId:string;slug:string;version:string;accept:true};
const version=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
export function checkedChoice(action:LifecycleAction,raw:unknown):ReleaseChoice|null{
  if(action==='release-info')return raw===null?null:deny('INVALID_INPUT',400);
  const c=exact(raw,['requestId','slug','version','accept']);
  if(!ordinaryLabel(c.slug)||c.accept!==true||!uuid(c.requestId)||!version(c.version))return deny('INVALID_INPUT',400);
  return c;
}
export function checkedReleaseStatus(raw:unknown,slug:string,revision:number):ReleaseStatus|undefined{
  const r=exact(raw,['state','slug','version','revision','remaining','until']);
  if(r.state==='disabled')return;
  if(!['held','published','withdrawn','recovering','review','frozen'].includes(r.state)||
    !version(r.version)||r.slug!==slug||r.revision!==revision||!Number.isSafeInteger(r.remaining)||
    r.remaining<0||r.remaining>30||(r.state==='recovering')!==(r.remaining>0)||
    (['recovering','review'].includes(r.state)?
     (!Number.isSafeInteger(r.until)||r.until<1||r.until>8640000000000000):r.until!==null))
    throw Error('INVALID_RELEASE_STATUS');
  return r;
}
export function checkedReleaseReceipt(raw:unknown,siteId:string,action:LifecycleAction,choice:ReleaseChoice){
  const r=exact(raw,['state','siteId','action','requestId']);
  if(r.state!=='confirmed'||r.siteId!==siteId||r.action!==action||r.requestId!==choice.requestId)
    throw Error('INVALID_RELEASE_RECEIPT');
  return r;
}
