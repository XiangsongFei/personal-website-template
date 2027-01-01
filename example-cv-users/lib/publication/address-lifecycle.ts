// The registry host supplies identity, current time and an independent activation
// generation. Do not populate these fields from a visitor or editor request.
import {uuid} from '../business/protocol.mjs';
import {normalizeSlug} from './workspace-site.ts';

export const releasePeriod=30*24*60*60*1000;
export function ordinaryLabel(value:unknown):value is string{
  return typeof value==='string'&&normalizeSlug(value)===value&&
    !['ops','company','xiangsongfei'].includes(value);
}
export type AddressRecord={
  slug:string;org:string|null;epoch:number;revision:number;
  state:'held'|'published'|'withdrawn'|'recovering'|'available'|'frozen';
  until:number|null;publicationId:string|null;
};
type Check={slug:string;epoch:number;validUntil:number;confirmed:boolean};
type Review={ordinary:boolean;disputed:boolean;protected:boolean;verified:boolean;
  priorRouteClosed:boolean;cacheCleared:boolean;mediaRevoked:boolean};
type Change={action:'hold'|'publish'|'withdraw'|'release'|'cancel'|'review'|'freeze';
  expected:number;epoch:number;org:string;slug:string;accept?:boolean;
  publicationId?:string;checks?:Review};
const valid=(v:number)=>Number.isSafeInteger(v)&&v>0;
export function canServe(record:AddressRecord,org:string,publicationId:string,now:number,gate:Check){
  return !!gate&&!!record&&valid(now)&&valid(gate.validUntil)&&gate.validUntil>now&&
    gate.confirmed===true&&valid(gate.epoch)&&record.epoch===gate.epoch&&
    record.slug===gate.slug&&ordinaryLabel(record.slug)&&uuid(org)&&record.org===org&&
    record.state==='published'&&record.until===null&&uuid(publicationId)&&record.publicationId===publicationId;
}
// Pure transition inside the company's single-writer registry. The caller owns
// CAS, idempotent receipts and operator checks, not the editor-side component.
export function lifecycle(r:AddressRecord,c:Change,now:number):AddressRecord{
  if(!valid(now)||!valid(r.epoch)||!valid(r.revision)||!valid(r.revision+1)||
     !valid(r.epoch+1)||!uuid(c.org)||!ordinaryLabel(r.slug)||c.slug!==r.slug||
     c.epoch!==r.epoch||c.expected!==r.revision)throw Error('STALE_ADDRESS');
  const next={slug:r.slug,org:r.org,epoch:r.epoch,revision:r.revision+1,until:null,publicationId:null};
  if(c.action==='hold'&&r.state==='available'&&r.org===null)
    return {...next,org:c.org,state:'held',epoch:r.epoch+1};
  if(!r.org||r.org!==c.org)throw Error('OWNER_CHANGED');
  if(c.action==='freeze')return {...next,state:'frozen',epoch:r.epoch+1};
  if(c.action==='publish'&&['held','withdrawn','published'].includes(r.state)&&
     typeof c.publicationId==='string'&&uuid(c.publicationId)&&c.accept===true)
    return {...next,state:'published',publicationId:c.publicationId};
  if(c.action==='withdraw'&&r.state==='published')return {...next,state:'withdrawn'};
  if(c.action==='release'&&c.accept===true&&['held','withdrawn','published'].includes(r.state)&&valid(now+releasePeriod))
    return {...next,state:'recovering',until:now+releasePeriod,epoch:r.epoch+1};
  if(r.state==='recovering'&&r.until!==null&&valid(r.until)){
    if(c.action==='cancel'&&now<r.until)return {...next,state:'held'};
    const proof=c.checks;
    if(c.action==='review'&&now>=r.until&&proof){
      if(proof.disputed||proof.protected||proof.verified)
        return {...next,state:'frozen',epoch:r.epoch+1};
      if(proof.disputed===false&&proof.protected===false&&proof.verified===false&&
          proof.ordinary===true&&proof.priorRouteClosed===true&&proof.cacheCleared===true&&proof.mediaRevoked===true)
        return {...next,state:'available',org:null,epoch:r.epoch+1};
    }
  }
  throw Error('TRANSITION_DENIED');
}
