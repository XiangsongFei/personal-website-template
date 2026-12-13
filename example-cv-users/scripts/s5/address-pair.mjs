// Offline handoff between voluntary workspace activation and the separately
// approved address operation. No network, credentials or database access.
import {readFileSync} from 'node:fs';
import {exact,uuid} from '../../lib/business/protocol.mjs';
import {ownerReleaseHost} from '../../lib/publication/owner-site-release-contract.ts';
import {validSiteSlug} from '../../lib/site/model.ts';

const zone='example-cv.com';
const service='example-cv-users';
const invalid=()=>{throw Error('ADDRESS_PAIR_SCOPE');};

// The approvals and current rows come from distinct sources. Neither is
// proof of TLS readiness. The executor must lock and recheck these identities.
export function prepareAddressPair(input){
  const {approved,sites,defaultAddressVerifiedAt,enabledAddresses}=exact(input,
    ['approved','sites','defaultAddressVerifiedAt','enabledAddresses']);
  if(defaultAddressVerifiedAt!==null||enabledAddresses!==0||
    !Array.isArray(approved)||approved.length!==2||!Array.isArray(sites)||sites.length!==2)invalid();
  for(const site of sites)exact(site,['ownerId','siteId','domainId','slug','hostname','kind','primary',
    'domainState','domainVerifiedAt','active','ownerActive','addressAssigned','publicationState','publicationRevision','snapshotId']);
  const identities=new Set(),hosts=new Set();
  const targets=approved.map(item=>{
    const {ownerId,siteId,domainId,slug}=exact(item,['ownerId','siteId','domainId','slug']);
    for(const id of [ownerId,siteId,domainId]){
      if(!uuid(id)||id==='00000000-0000-0000-0000-000000000000'||identities.has(id))invalid();
      identities.add(id);
    }
    if(typeof slug!=='string'||!validSiteSlug(slug))invalid();
    const hostname=slug+'.sites.'+zone;
    const site=sites.find(row=>row.siteId===siteId);
    if(!site||site.ownerId!==ownerId||site.domainId!==domainId||site.slug!==slug||
      site.kind!=='platform'||site.hostname!==hostname||!ownerReleaseHost.test(hostname)||hosts.has(hostname)||
      site.domainState!=='reserved'||site.domainVerifiedAt!==null||site.primary!==true||
      site.active!==true||site.ownerActive!==true||site.addressAssigned!==false||
      site.publicationState!=='unpublished'||site.publicationRevision!==0||site.snapshotId!==null)invalid();
    hosts.add(hostname);
    return {ownerId,siteId,domainId,hostname};
  });
  // Keep database IDs out of the provider payload. Never infer a verification
  // timestamp, a provider binding ID or a previously granted publication.
  return {
    reviewOnly:true,
    customDomains:targets.map(({hostname})=>({hostname,service,zone_name:zone,previews_enabled:false})),
    registerAfterVerification:targets.map(target=>({...target,automatic:false})),
    suspendIndividually:targets.map(({siteId,domainId,hostname})=>({siteId,domainId,hostname,automatic:false})),
    visitorRequests:targets.flatMap(({hostname})=>[
      {url:'https://'+hostname+'/',accept:'text/html'},
      {url:'https://'+hostname+'/en',accept:'text/html'},
      {url:'https://'+hostname+'/',accept:'application/json'},
    ]),
  };
}

if(import.meta.main){
  let input;
  try{input=JSON.parse(readFileSync(0,'utf8'));}
  catch(error){
    if(!(error instanceof SyntaxError))throw error;
    throw Error('ADDRESS_PAIR_INVALID_JSON');
  }
  const packet=prepareAddressPair(input);
  process.stdout.write(JSON.stringify(packet,null,2)+'\n');
}
