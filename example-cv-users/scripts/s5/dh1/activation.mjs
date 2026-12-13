import {validSiteSlug} from '../../../lib/site/model.ts';
// Private service composition. Only the target-specific launcher supplies
// exchange, approved slots and database reader. Never accept them over HTTP.
import {readOwnerSetupCall,readOwnerSetupReply,setupFingerprint} from '../../../lib/site/owner-setup-contract.ts';
import {requireScope as check,validId} from '../pair/window.mjs';
import {gateOwner} from '../pair/admission.mjs';
import {bindRegistration,suspension} from '../pair/addresses.mjs';

export function siteScope(target,slots){
  check(Array.isArray(slots)&&slots.length===2);
  const ids=new Set();
  const sites=slots.map(({slot,uid,siteId,requestId,slug,fingerprint})=>{
    check([1,2].includes(slot)&&[uid,siteId,requestId].every(validId)&&
      typeof fingerprint==='string'&&/^[0-9a-f]{64}$/.test(fingerprint));
    for(const id of [uid,siteId,requestId]){check(!ids.has(id));ids.add(id);}
    check(typeof slug==='string'&&validSiteSlug(slug));
    return Object.freeze({slot,siteId,ownerId:uid,requestId,slug,fingerprint,
      hostname:slug+'.sites.example.test',automatic:false});
  }).sort((a,b)=>a.slot-b.slot);
  check(sites[0].slot===1&&sites[1].slot===2&&sites[0].slug!==sites[1].slug);
  return Object.freeze({...target,sites:Object.freeze(sites),select(id){
    const site=sites.find(s=>s.siteId===id);
    check(site);
    return site;
  }});
}

// No implicit create on login, status, loss of an HTTP reply or restart.
// Only a matching voluntary request can consume a one-shot intent.
export function setupReceiver(scope,{exchange,readAdmission,claim}){
  return async(who,input,signal)=>{
    const call=readOwnerSetupCall(structuredClone(input));
    const {action,args}=call;
    const site=scope.sites.find(row=>row.ownerId===who.uid);
    check(site);
    if(action!=='status'){
      const fingerprint=action==='create'?await setupFingerprint(args):args.fingerprint;
      check(site.fingerprint===fingerprint&&site.requestId===args.requestId);
      if(action==='create')check(args.slug===site.slug);
    }
    await gateOwner(scope,who,readAdmission,signal);
    if(action==='create'){
      check(await claim(site,call,signal)===true);
      await gateOwner(scope,who,readAdmission,signal);
    }
    const reply=readOwnerSetupReply(await exchange('staging_workspace_setup',call,signal),call,true);
    signal.throwIfAborted();
    scope.live();
    if('siteId' in reply)check(reply.siteId===site.siteId);
    if(reply.state==='ready')check(reply.slug===site.slug&&
      await setupFingerprint({...reply,requestId:site.requestId})===site.fingerprint);
    return reply;
  };
}

// Consume the committed rows of the restricted two-owner read AFTER setup
// has stopped. Unlike the platform inventory, this keeps kind=test and .test.
export function registeredSites(scope,rows){
  scope.live();
  check(Array.isArray(rows)&&rows.length===2);
  const sites=scope.sites.map(site=>{
    const row=rows.find(x=>x.slot===site.slot);
    check(row&&row.owner_id===site.ownerId&&row.site_id===site.siteId&&row.request_id===site.requestId&&
      row.fingerprint===site.fingerprint&&row.hostname===site.hostname&&validId(row.domain_id)&&
      row.state==='unpublished'&&[0,'0'].includes(row.publication_revision)&&row.snapshot_id===null&&
      ['zh','en'].includes(row.default_locale)&&typeof row.database_cut==='string'&&row.database_cut.length>0);
    return Object.freeze({...site,domainId:row.domain_id});
  });
  check(new Set(sites.flatMap(s=>[s.siteId,s.ownerId,s.domainId,s.requestId])).size===8&&
    rows[0].database_cut===rows[1].database_cut);
  return Object.freeze({...scope,sites:Object.freeze(sites),select(id){
    const row=sites.find(x=>x.siteId===id);
    check(row);
    return row;
  }});
}

// H1 uses two closed private origin bindings, never a Cloudflare DNS receipt.
export function registrationArgs(scope,receipts){
  scope.live();
  check(Array.isArray(receipts)&&receipts.length===2);
  const targets=scope.sites.map(site=>{
    const r=receipts.find(row=>row.hostname===site.hostname);
    check(r&&validId(site.domainId)&&r.kind==='isolated-host'&&r.target===scope.target&&
      r.windowId===scope.windowId&&r.workerVersion===scope.workerVersion&&r.closedStatus===421&&
      r.siteId===site.siteId&&r.domainId===site.domainId&&validId(r.bindingId)&&r.verified===true&&
      typeof r.verifiedAt==='string'&&Date.parse(r.verifiedAt)>=scope.from&&Date.parse(r.verifiedAt)<=Date.now()&&
      Date.parse(r.verifiedAt)<scope.until&&new Date(r.verifiedAt).toISOString()===r.verifiedAt);
    return {...site,bindingId:r.bindingId,verifiedAt:r.verifiedAt};
  });
  check(targets[0].bindingId!==targets[1].bindingId);
  return [JSON.stringify(targets),scope.target,scope.windowId,scope.workerVersion,
    new Date(scope.from).toISOString(),new Date(scope.until).toISOString()];
}

export function readMappings(scope,records,rows,stopped=[]){
  check(Array.isArray(rows)&&rows.length===2&&Array.isArray(records)&&records.length===2);
  for(const row of rows){
    const r=records.find(x=>x.siteId===row.siteId);
    check(r&&r.target===scope.target&&r.kind==='isolated-host'&&r.verified===true&&r.closedStatus===421&&
      validId(r.bindingId)&&row.bindingId===r.bindingId&&row.windowId===scope.windowId&&
      row.workerVersion===scope.workerVersion);
  }
  return bindRegistration(scope,records,rows,stopped);
}

// A generation-specific stop is still possible after the publish deadline.
export function stopArgs(scope,record,row){
  check(record.target===scope.target&&record.kind==='isolated-host'&&record.verified===true&&
    record.closedStatus===421&&validId(record.bindingId));
  const [site,domain,host,at]=suspension(scope,record,row);
  check(record.workerVersion===scope.workerVersion&&row.workerVersion===scope.workerVersion);
  return [site,domain,host,at,scope.target,scope.windowId,scope.workerVersion,row.bindingId];
}
