import {createHash} from 'node:crypto';
import {exact,uuid} from '../../../lib/business/protocol.mjs';
import {TARGET} from '../../../lib/config.ts';
import {prepareAddressPair} from '../address-pair.mjs';

export function requireScope(ok){
  if(!ok)throw Error('PILOT_SCOPE_UNAVAILABLE');
}
export const label=value=>createHash('sha256').update(value).digest('hex');
export const validId=id=>uuid(id)&&id!=='00000000-0000-0000-0000-000000000000';

// Sealed admission inputs are supplied by an independent operator. No request
// body, token claim or browser setting may select or extend this scope.
export function openWindow(input){
  const {target,windowId,workerVersion,from,until,inventory,slots}=exact(input,
    ['target','windowId','workerVersion','from','until','inventory','slots']);
  requireScope(target===TARGET&&validId(windowId)&&validId(workerVersion)&&Number.isSafeInteger(from)&&
    Number.isSafeInteger(until)&&from>=0&&from<until&&until<=8640000000000000);
  const packet=prepareAddressPair(inventory);
  requireScope(Array.isArray(slots)&&slots.length===2);
  for(const row of slots){
    exact(row,['slot','uid','approvedUntil','requestId','fingerprint']);
    requireScope(validId(row.requestId)&&typeof row.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(row.fingerprint)&&
      [1,2].includes(row.slot)&&Number.isSafeInteger(row.approvedUntil)&&row.approvedUntil===until);
  }
  requireScope(slots[0].slot!==slots[1].slot);
  const sites=packet.registerAfterVerification.map(target=>{
    const slot=slots.find(x=>x.uid===target.ownerId);
    requireScope(slot);
    return Object.freeze({...target,slot:slot.slot,requestId:slot.requestId,fingerprint:slot.fingerprint});
  });
  function live(){
    const now=Date.now();
    requireScope(from<=now&&now<until);
  }
  function select(siteId){
    const site=sites.find(x=>x.siteId===siteId);
    requireScope(site);
    return site;
  }
  return Object.freeze({target,windowId,workerVersion,from,until,sites:Object.freeze(sites),live,select});
}

// Consume the shared subset of B2 observeSite output, never its staging
// receipt as live authority. The actual domain ID comes from the inventory.
export function matchActivation(site,observation){
  const {owner,site:id,siteCount,publication,setup}=observation;
  requireScope(owner===label(site.ownerId)&&id===label(site.siteId)&&siteCount===1&&
    publication.state==='unpublished'&&publication.revision===0&&publication.snapshot===null&&
    Array.isArray(setup.domains)&&setup.domains.length===1);
  const [domain]=setup.domains;
  requireScope(domain.site===id&&domain.primary===true&&domain.kind==='platform'&&
    domain.hostname===site.hostname&&domain.slug+'.sites.example-cv.com'===site.hostname&&
    domain.state==='reserved'&&domain.verified===false);
}

// Must be called with an independently authenticated principal and a fresh,
// authoritative read. This is an additional pilot restriction only.
export async function eligible(scope,actor,readAdmission,signal){
  scope.live();
  const site=scope.select(actor.siteId);
  const {uid,sid,grantId}=actor;
  requireScope(uid===site.ownerId&&validId(sid)&&validId(grantId));
  signal.throwIfAborted();
  const record=await readAdmission({target:scope.target,windowId:scope.windowId,slot:site.slot,
    siteId:site.siteId,uid,sid,grantId},signal);
  scope.live();
  signal.throwIfAborted();
  requireScope(record?.active===true&&record.target===scope.target&&record.windowId===scope.windowId&&
    record.uid===uid&&record.sid===sid&&record.grantId===grantId&&record.siteId===site.siteId&&
    record.slot===site.slot&&record.approvedUntil===scope.until&&
    Number.isSafeInteger(record.expiresAt)&&Date.now()<record.expiresAt);
  return site;
}
