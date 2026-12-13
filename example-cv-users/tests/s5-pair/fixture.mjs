import {bindRegistration} from '../../scripts/s5/pair/addresses.mjs';
import {randomUUID as id} from 'node:crypto';
import {TARGET} from '../../lib/config.ts';
import {openWindow,label} from '../../scripts/s5/pair/window.mjs';
import {digest} from '../../scripts/j2/directory.mjs';
import {fixturePng} from '../fixtures/private-assets.mjs';

export function pair(){
  const from=Date.now()-10000,until=Date.now()+60000;
  const approved=['sample-a','sample-b'].map(slug=>({slug,ownerId:id(),siteId:id(),domainId:id()}));
  const sites=approved.map(row=>({...row,hostname:row.slug+'.sites.example-cv.com',kind:'platform',primary:true,
    active:true,ownerActive:true,addressAssigned:false,domainState:'reserved',domainVerifiedAt:null,
    publicationState:'unpublished',publicationRevision:0,snapshotId:null}));
  const workerVersion=id();
  const input={workerVersion,from,until,windowId:id(),target:TARGET,inventory:{approved,sites,enabledAddresses:0,defaultAddressVerifiedAt:null},
    slots:approved.map(({ownerId},i)=>({slot:i+1,uid:ownerId,requestId:id(),fingerprint:label(id()),approvedUntil:until}))};
  const raw=openWindow(input);
  const observations=sites.map(({siteId,ownerId,slug,hostname})=>({
    site:label(siteId),owner:label(ownerId),siteCount:1,publication:{revision:0,state:'unpublished',snapshot:null},
    setup:{domains:[{site:label(siteId),slug,hostname,verified:false,primary:true,kind:'platform',state:'reserved'}]},
  }));
  const bindings=sites.map(({hostname})=>({hostname,workerVersion,windowId:input.windowId,type:'custom-domain',
    bindingId:id(),verifiedAt:from+100,zone:'example-cv.com',service:'example-cv-users',tls:true,dns:true,closedStatus:421}));
  const records=raw.sites.map((site,i)=>({...site,windowId:input.windowId,bindingId:bindings[i].bindingId,
    verifiedAt:new Date(bindings[i].verifiedAt).toISOString(),workerVersion}));
  const rows=records.map(({domainId,hostname,verifiedAt,siteId})=>({siteId,domainId,hostname,verifiedAt,
    enabled:true,automatic:false,totalEnabled:2,defaultOff:true,exactMillis:true}));
  const scope=bindRegistration(raw,records,rows);
  const {siteId,ownerId,hostname}=sites[0];
  const actor={uid:ownerId,siteId,sid:id(),grantId:id()};
  const admission={...actor,target:TARGET,windowId:input.windowId,active:true,slot:1,approvedUntil:until,expiresAt:until};
  const file={slot:'avatar',kind:'avatar',assetId:id(),objectVersion:id(),nativeVersion:id(),sha256:label(fixturePng),
    size:fixturePng.length,displayName:'image.png'};
  const referenceId=id();
  const release={origin:'https://'+hostname,siteId,snapshotId:id(),publicationRevision:2,
    snapshot:{material:{appearance:null,files:[file]}},references:[{slot:file.slot,referenceId}]};
  const locator={hostname,siteId,assetId:file.assetId,version:file.nativeVersion,snapshotId:release.snapshotId,
    publicationRevision:release.publicationRevision,referenceId};
  const checkpoint={...records[0],target:TARGET,windowId:input.windowId,complete:true,enabled:true,state:'published',
    snapshotId:release.snapshotId,publicationRevision:2,observedRevision:2,
    materialDigest:digest([release.snapshot,release.references]),files:[{...file,referenceId}]};
  return {input,scope,raw,records,rows,approval:{observations,bindings,workerVersion},actor,admission,file,locator,release,checkpoint};
}
