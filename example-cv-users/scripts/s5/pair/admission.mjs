import {readReleaseCall} from '../../../lib/publication/owner-site-release-contract.ts';
import {requireScope,validId} from './window.mjs';

// lookup returns a current two-slot record from outside the application DB.
// readGrant performs the independent 04-admission query, never an API RPC.
export function admissionReader(scope,{lookup,readGrant}){
  requireScope(typeof lookup==='function'&&typeof readGrant==='function'&&lookup!==readGrant);
  return async({uid,sid,siteId},signal)=>{
    scope.live();
    signal.throwIfAborted();
    const site=scope.select(siteId);
    requireScope(site.ownerId===uid&&validId(sid));
    const active=await lookup(scope.windowId,site.slot,signal);
    requireScope(active?.active===true&&active.uid===uid&&active.siteId===siteId&&active.slot===site.slot&&
      active.target===scope.target&&active.windowId===scope.windowId&&active.approvedUntil===scope.until&&
      active.sid===sid&&validId(active.grantId));
    const rows=await readGrant([uid,siteId,sid,active.grantId],signal);
    signal.throwIfAborted();
    scope.live();
    requireScope(Array.isArray(rows)&&rows.length===1);
    const row=rows[0];
    const expiresAt=typeof row.expiresAt==='string'&&/^[1-9][0-9]{0,15}$/.test(row.expiresAt)?
      Number(row.expiresAt):row.expiresAt;
    requireScope(row.uid===uid&&row.siteId===siteId&&row.sid===sid&&row.grantId===active.grantId&&
      Number.isSafeInteger(expiresAt)&&Date.now()<expiresAt);
    return Object.freeze({...active,expiresAt});
  };
}

// Only called after normal account verification. The gate covers receipt
// recovery and prepare, including paths which never request a Storage lease.
export async function gateOwner(scope,who,readAdmission,signal){
  const site=scope.sites.find(x=>x.ownerId===who.uid);
  requireScope(site&&validId(who.session_id));
  const row=await readAdmission({uid:who.uid,sid:who.session_id,siteId:site.siteId},signal);
  signal.throwIfAborted();
  scope.live();
  requireScope(row?.active===true&&row.siteId===site.siteId&&row.uid===who.uid&&row.sid===who.session_id&&
    row.target===scope.target&&row.windowId===scope.windowId&&row.slot===site.slot&&
    row.approvedUntil===scope.until&&validId(row.grantId)&&Number.isSafeInteger(row.expiresAt)&&Date.now()<row.expiresAt);
  return row;
}

// Candidate hook for the release receiver. A pause affects only NEW publish
// requests. The original RPC remains authoritative for every operation.
export async function beforeRelease(scope,who,body,readAdmission,signal){
  const {target,command,view}=readReleaseCall(body);
  const row=await gateOwner(scope,who,readAdmission,signal);
  requireScope(row.siteId===target);
  if(view==='submit'&&command.action==='publish'){
    const generation=scope.generation(target);
    requireScope(row.publishEnabled===true&&generation.enabled&&row.bindingId===generation.bindingId&&
      row.verifiedAt===generation.verifiedAt&&row.workerVersion===scope.workerVersion);
  }
}
