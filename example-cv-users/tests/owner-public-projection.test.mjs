import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {createPublicProjectionReader,handleOwnerPublicProjection,startOwnerPublicProjectionService}
  from '../lib/publication/owner-public-projection.node.mjs';
import {ownerReleaseProjectionOrigin} from '../lib/publication/owner-site-release-contract.ts';

const current='ordinary-owner.sites.example-cv.com';
const peer=Array(32).fill('AB').join(':');
const authority=new URL(ownerReleaseProjectionOrigin).host;
const expected={origin:'https://'+current,siteId:randomUUID(),snapshotId:randomUUID(),
  publicationRevision:2,snapshot:{material:{}},references:[]};

function request({url='/current',method='POST',headers=[],raw=JSON.stringify({hostname:current})}={}){
  return Object.assign(Readable.from([Buffer.from(raw)]),{method,url,complete:true,
    rawHeaders:['Host',authority,'Content-Type','application/json',...headers]});
}

test('visitor projection admits only the pinned peer and fixed host-shaped lookup',async()=>{
  const calls=[];
  const read=createPublicProjectionReader({async queryReadOnly(statement,args,signal){
    calls.push({statement,args,signal});
    return [{release:expected}];
  }});
  const signal=new AbortController().signal;
  const options={read,signal,trustedFingerprint:peer,peerFingerprint:peer};
  for(const input of [
    {method:'GET'}, {url:'/current?host='+current}, {url:'/rpc/get_my_site'},
    {headers:['Cookie','untrusted=token']},{headers:['Authorization','Bearer reject']},
    {headers:['Host',authority]}, {raw:'{"hostname":"'+current+'","hostname":"'+current+'"}'},
    {raw:JSON.stringify({hostname:'ordinary-owner.sites.example.test'})},
    {raw:JSON.stringify({hostname:current,private:true})},{raw:'x'.repeat(257)},
  ])assert.equal((await handleOwnerPublicProjection(request(input),options)).status,404);
  assert.equal((await handleOwnerPublicProjection(request(),{...options,peerFingerprint:undefined})).status,404);
  assert.deepEqual(calls,[]);
  const result=await handleOwnerPublicProjection(request(),options);
  assert.equal(result.status,200);
  assert.deepEqual(JSON.parse(result.body),expected);
  assert.equal(calls.length,1);
  assert.match(calls[0].statement,/session_user='ecv_owner_projection_login' AND current_user=session_user/);
  assert.match(calls[0].statement,/current_setting\('transaction_read_only'\)='on'/);
  assert.match(calls[0].statement,/site_api\.read_owner_public_release\(\$1::text\)/);
  assert.deepEqual(calls[0].args,[current]);
  assert.equal(calls[0].signal,signal);
});

test('visitor projection conceals removed hosts, rejects mismatched output and closes on disabled startup',async()=>{
  const context={signal:new AbortController().signal,trustedFingerprint:peer,peerFingerprint:peer};
  const read=async()=>{throw Object.assign(Error('not found'),{code:'PT404'});};
  assert.equal((await handleOwnerPublicProjection(request(),{...context,read})).status,404);
  assert.equal((await handleOwnerPublicProjection(request(),{...context,read:async()=>null})).status,404);
  const wrongRole=createPublicProjectionReader({queryReadOnly:async()=>[{release:null}]});
  assert.equal((await handleOwnerPublicProjection(request(),{...context,read:wrongRole})).status,503);
  const altered={...expected,origin:'https://another-owner.sites.example-cv.com'};
  assert.equal((await handleOwnerPublicProjection(request(),{...context,read:async()=>altered})).status,503);
  const controller=new AbortController();
  controller.abort();
  await handleOwnerPublicProjection(request(),{...context,signal:controller.signal,read:()=>assert.fail('aborted')});
  await assert.rejects(startOwnerPublicProjectionService(),/PUBLIC_PROJECTION_NOT_CONFIGURED/);
});
