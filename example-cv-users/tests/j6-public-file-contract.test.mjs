import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {sha256} from '../lib/business/protocol.mjs';
import {readJ6PublishedFile} from '../scripts/j6/public-file-contract.mjs';

async function fixture(){
  const origin='https://portfolio.example.invalid';
  const siteId=randomUUID(),snapshotId=randomUUID(),referenceId=randomUUID();
  const bytes=Buffer.from('synthetic pinned image bytes');
  const file={siteId,referenceId,slot:'avatar',assetId:randomUUID(),version:randomUUID(),
    sha256:await sha256(bytes),size:bytes.length};
  const state={origin,siteId,pointer:{snapshotId,revision:3},snapshot:{id:snapshotId,siteId,publicFiles:[file]}};
  const locator={origin,snapshotId,publicationRevision:3,referenceId};
  return {state,locator,bytes,file};
}

test('J6 reads only an explicitly public pinned file version from the verified immutable snapshot',async()=>{
  const {state,locator,bytes,file}=await fixture();
  let reads=0;
  const result=await readJ6PublishedFile(locator,{
    async readCurrentVerifiedAddress(origin){assert.equal(origin,locator.origin);reads++;return state;},
    async readPinnedVersion(selected){
      assert.deepEqual([selected.siteId,selected.asset,selected.version,selected.digest],
        [file.siteId,file.assetId,file.version,file.sha256]);
      return bytes;
    },
  });
  assert.equal(reads,2);
  assert.deepEqual(Object.keys(result).sort(),['bytes','cacheControl','mime']);
  assert.equal(result.cacheControl,'no-store');
  assert.equal(result.mime,'image/png');
  assert.deepEqual(Buffer.from(result.bytes),bytes);
});

test('J6 invalid file locators fail closed before any publication or Storage lookup',async()=>{
  let lookups=0;
  const adapter={
    async readCurrentVerifiedAddress(){lookups++;},
    async readPinnedVersion(){lookups++;},
  };
  const {proxy,revoke}=Proxy.revocable({}, {});
  revoke();
  for(const locator of [null,undefined,[],false,'https://portfolio.example.invalid',{},proxy,{
    get origin(){throw Error('fixture decode failed');},
  }]){
    assert.equal(await readJ6PublishedFile(locator,adapter),null);
  }
  assert.equal(lookups,0);
});

test('J6 withdrawal and republishing at a later revision invalidate the old locator',async()=>{
  const {state,locator,bytes}=await fixture();
  for(const pointer of [{snapshotId:null,revision:4},{snapshotId:locator.snapshotId,revision:5}]){
    let reads=0;
    const result=await readJ6PublishedFile(locator,{
      async readCurrentVerifiedAddress(){return ++reads===1?state:{...state,pointer};},
      async readPinnedVersion(){return bytes;},
    });
    assert.equal(result,null);
    let byteReads=0;
    assert.equal(await readJ6PublishedFile(locator,{
      async readCurrentVerifiedAddress(){return {...state,pointer};},
      async readPinnedVersion(){byteReads++;return bytes;},
    }),null);
    assert.equal(byteReads,0);
  }
});

test('J6 rejects a foreign address, snapshot, or file and never reads an unpublished reference',async()=>{
  const {state,locator,bytes,file}=await fixture();
  for(const changed of [
    {...state,origin:'https://other.example.invalid'},
    {...state,snapshot:{...state.snapshot,siteId:randomUUID()}},
    {...state,snapshot:{...state.snapshot,id:randomUUID()}},
    {...state,snapshot:{...state.snapshot,publicFiles:[{...file,siteId:randomUUID()}]}},
    {...state,snapshot:{...state.snapshot,publicFiles:[]}},
    {...state,snapshot:{...state.snapshot,publicFiles:[file,{...file}]}},
  ]){
    let byteReads=0;
    assert.equal(await readJ6PublishedFile(locator,{
      async readCurrentVerifiedAddress(){return changed;},
      async readPinnedVersion(){byteReads++;return bytes;},
    }),null);
    assert.equal(byteReads,0);
  }
});

test('J6 rejects mismatched bytes or a changed pinned version during the read',async()=>{
  const {state,locator,bytes,file}=await fixture();
  assert.equal(await readJ6PublishedFile(locator,{
    async readCurrentVerifiedAddress(){return state;},
    async readPinnedVersion(){return Buffer.alloc(bytes.length);},
  }),null);
  let reads=0;
  assert.equal(await readJ6PublishedFile(locator,{
    async readCurrentVerifiedAddress(){
      return ++reads===1?state:{...state,snapshot:{...state.snapshot,publicFiles:[{...file,version:randomUUID()}]}};
    },
    async readPinnedVersion(){return bytes;},
  }),null);
});
