import {exact} from '../../../lib/business/protocol.mjs';
import {matchActivation,requireScope} from './window.mjs';

// Only parameter arrays. No database client, activation, DNS or commit.
export function registration(scope,{observations,bindings,workerVersion}){
  scope.live();
  requireScope(Array.isArray(observations)&&observations.length===2&&
    Array.isArray(bindings)&&bindings.length===2&&workerVersion===scope.workerVersion);
  const targets=[],proofs=[];
  for(const site of scope.sites){
    const {ownerId,siteId,domainId,hostname,automatic}=site;
    const observation=observations.find(o=>o.setup.domains[0]?.hostname===hostname);
    requireScope(observation);
    matchActivation(site,observation);
    const receipt=bindings.find(x=>x.hostname===hostname);
    const {bindingId,verifiedAt}=exact(receipt,['bindingId','hostname','verifiedAt','windowId','workerVersion',
      'service','zone','dns','tls','closedStatus','type']);
    requireScope(receipt.windowId===scope.windowId&&receipt.workerVersion===workerVersion&&
      receipt.zone==='example-cv.com'&&receipt.service==='example-cv-users'&&receipt.type==='custom-domain'&&
      receipt.dns===true&&receipt.tls===true&&receipt.closedStatus===421&&
      typeof bindingId==='string'&&bindingId.length>0&&bindingId.trim()===bindingId&&
      Number.isSafeInteger(verifiedAt)&&verifiedAt>=scope.from&&verifiedAt<=Date.now());
    targets.push({ownerId,siteId,domainId,hostname,automatic,requestId:site.requestId,fingerprint:site.fingerprint});
    proofs.push({hostname,bindingId,verifiedAt:new Date(verifiedAt).toISOString()});
  }
  requireScope(proofs[0].bindingId!==proofs[1].bindingId);
  return [JSON.stringify(targets),JSON.stringify(proofs),new Date(scope.from).toISOString(),new Date(scope.until).toISOString()];
}

// Use only an independently retained registration record. A stop remains
// possible after expiry. No release, activation or re-enable operation exists.
function matchGeneration(scope,record,live){
  const {windowId,siteId,domainId,hostname,bindingId,verifiedAt}=record;
  const site=scope.select(siteId);
  requireScope(windowId===scope.windowId&&site.hostname===hostname&&site.domainId===domainId&&
    typeof bindingId==='string'&&bindingId.trim().length>0&&typeof verifiedAt==='string'&&
    Date.parse(verifiedAt)>=scope.from&&Date.parse(verifiedAt)<scope.until&&
    Date.parse(verifiedAt)<=Date.now()&&new Date(verifiedAt).toISOString()===verifiedAt&&
    live.windowId===windowId&&live.bindingId===bindingId&&live.verifiedAt===verifiedAt&&
    live.hostname===hostname&&live.domainId===domainId&&live.siteId===siteId&&
    live.exactMillis===true&&live.automatic===false);
  return [siteId,domainId,hostname,verifiedAt];
}

export function suspension(scope,record,live){
  requireScope(live.enabled===true);
  return matchGeneration(scope,record,live);
}

// Reconcile independently sealed receipts with 05-readback. Never infer a
// commit from a RETURNING row. This path emits no writes on an unknown result.
export function bindRegistration(scope,records,rows,stopped=[]){
  requireScope(Array.isArray(records)&&records.length===2&&Array.isArray(rows)&&rows.length===2&&
    Array.isArray(stopped)&&new Set(stopped).size===stopped.length);
  for(const id of stopped)scope.select(id);
  const generations=scope.sites.map(({siteId})=>{
    const record=records.find(r=>r.siteId===siteId);
    const row=rows.find(r=>r.siteId===siteId);
    requireScope(record&&row&&row.enabled===!stopped.includes(siteId)&&row.defaultOff===true&&
      row.totalEnabled===2-stopped.length&&record.workerVersion===scope.workerVersion);
    const {windowId,bindingId}=record;
    matchGeneration(scope,record,{...row,windowId,bindingId});
    return Object.freeze({siteId,bindingId,verifiedAt:row.verifiedAt,enabled:row.enabled});
  });
  requireScope(generations[0].bindingId!==generations[1].bindingId);
  return Object.freeze({...scope,generation(siteId){
    const entry=generations.find(item=>item.siteId===siteId);
    requireScope(entry);
    return entry;
  }});
}
