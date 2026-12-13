import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {prepareAddressPair} from '../scripts/s5/address-pair.mjs';

function pair(){
  const approved=['sample-a','sample-b'].map(slug=>({slug,ownerId:randomUUID(),siteId:randomUUID(),domainId:randomUUID()}));
  const sites=approved.map(row=>({...row,hostname:row.slug+'.sites.example-cv.com',kind:'platform',primary:true,
    active:true,ownerActive:true,addressAssigned:false,domainState:'reserved',domainVerifiedAt:null,
    publicationState:'unpublished',publicationRevision:0,snapshotId:null}));
  return {approved,sites,enabledAddresses:0,defaultAddressVerifiedAt:null};
}

test('two independent platform addresses produce disjoint provider, registration and stop inputs',()=>{
  const input=pair();
  input.sites.reverse();
  const result=prepareAddressPair(input);
  assert.equal(result.reviewOnly,true);
  for(const [index,{slug,ownerId,siteId,domainId}] of input.approved.entries()){
    const hostname=slug+'.sites.example-cv.com';
    assert.deepEqual(result.customDomains[index],{hostname,service:'example-cv-users',zone_name:'example-cv.com',previews_enabled:false});
    assert.deepEqual(result.registerAfterVerification[index],{ownerId,siteId,domainId,hostname,automatic:false});
    assert.deepEqual(result.suspendIndividually[index],{siteId,domainId,hostname,automatic:false});
    assert.deepEqual(result.visitorRequests.slice(index*3,index*3+3).map(r=>[r.url,r.accept]),[
      ['https://'+hostname+'/','text/html'],['https://'+hostname+'/en','text/html'],['https://'+hostname+'/','application/json'],
    ]);
  }
});

test('the pilot cannot turn into an automatic backfill or expose an earlier publication',()=>{
  for(const patch of [{active:false},{ownerActive:false},{primary:false},{addressAssigned:true},{kind:'test'},
    {domainState:'disabled'},{domainVerifiedAt:'2026-01-01'},{publicationState:'published'},
    {hostname:'admin.example-cv.com'},{publicationRevision:1},{snapshotId:randomUUID()},
    {siteId:randomUUID()},{ownerId:randomUUID()},{domainId:randomUUID()}]){
    const input=pair();
    Object.assign(input.sites[1],patch);
    assert.throws(()=>prepareAddressPair(input),/ADDRESS_PAIR_SCOPE/);
  }
  for(const patch of [{defaultAddressVerifiedAt:'2026-01-01'},{enabledAddresses:1},{approved:[]},{sites:[]}]){
    assert.throws(()=>prepareAddressPair({...pair(),...patch}),/ADDRESS_PAIR_SCOPE/);
  }
  for(const field of ['siteId','ownerId','domainId','slug']){
    const input=pair();
    for(const list of [input.approved,input.sites])list[1][field]=list[0][field];
    if(field==='slug')input.sites[1].hostname=input.sites[0].hostname;
    assert.throws(()=>prepareAddressPair(input),/ADDRESS_PAIR_SCOPE/);
  }
  for(const slug of ['admin','www','api','*.other','a.b','aBz']){
    const input=pair();
    input.approved[0].slug=input.sites[0].slug=slug;
    input.sites[0].hostname=slug+'.sites.example-cv.com';
    assert.throws(()=>prepareAddressPair(input),/ADDRESS_PAIR_SCOPE/);
  }
});

test('the offline command emits one complete packet or no output',()=>{
  const script=new URL('../scripts/s5/address-pair.mjs',import.meta.url);
  const run=input=>spawnSync(process.execPath,[fileURLToPath(script)],{input,encoding:'utf8'});
  const source=pair();
  const ok=run(JSON.stringify(source));
  assert.equal(ok.status,0,ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout),prepareAddressPair(source));
  for(const input of [JSON.stringify({...source,enabledAddresses:1}),'private-invalid-input']){
    const rejected=run(input);
    assert.equal(rejected.status,1);
    assert.equal(rejected.stdout,'');
    assert.doesNotMatch(rejected.stderr,/private-invalid-input/);
  }
});
