import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {proveJ6ShareWithdrawal} from '../scripts/j6/share-withdrawal-evidence.mjs';
import {bindJ6NativeShareObservation} from '../scripts/j6/native-share-observation.mjs';

function fixture(){
  const [siteId,shareId,assetId,nativeVersion,withdrawKey,revokeKey,snapshotId]=Array.from({length:7},()=>randomUUID());
  const expectedBytes=Buffer.from('%PDF-1.4\nSynthetic test bytes.\n');
  const publication={siteId,revision:2,snapshotId,outboxSHA:sha256('publication event')};
  const share={shareId,assetId,nativeVersion,sha256:sha256(expectedBytes),size:expectedBytes.length,
    expiresAt:'2026-12-09T00:00:00.000Z',revokedAt:null};
  const records=[];
  const adapter={
    observe:()=>({publication,share}),
    withdraw({requestId,publicationRevision}){
      assert.deepEqual([requestId,publicationRevision],[withdrawKey,publication.revision]);
      publication.revision++;
      publication.snapshotId=null;
      publication.outboxSHA=sha256('withdrawal event');
      return {requestId,revision:publication.revision,snapshotId:null};
    },
    revoke({requestId}){
      assert.equal(requestId,revokeKey);
      share.revokedAt='2026-12-02T00:00:00.000Z';
      return {requestId,shareId,revokedAt:share.revokedAt};
    },
    recipient({method,headers}){
      const status=share.revokedAt?410:headers.Range?416:200;
      return new Response(status===200&&method==='GET'?expectedBytes:null,{status,headers:{'Cache-Control':'private, no-store',
        ...(status===200?{'Content-Type':'application/pdf','Content-Length':String(expectedBytes.length)}:{})}});
    },
    record:value=>records.push(value),
  };
  return {scope:{siteId,shareId,assetId,nativeVersion,withdrawKey,revokeKey,expectedBytes},adapter,publication,share,records};
}

test('J6-C independently checks pinned private bytes and public withdrawal in both directions',async()=>{
  const {scope,adapter,records}=fixture();
  const proof=await proveJ6ShareWithdrawal(scope,adapter);
  assert.deepEqual(proof,{siteId:scope.siteId,shareId:scope.shareId,assetId:scope.assetId,nativeVersion:scope.nativeVersion,
    sha256:sha256(scope.expectedBytes),size:scope.expectedBytes.length,withdrawKey:scope.withdrawKey,revokeKey:scope.revokeKey,
    publicationRevision:3,rangeDenied:true,revocationDenied:true});
  assert.deepEqual(records,[proof]);
});

test('J6-C rejects a withdrawal that changes the pinned private share and a revoke that changes the Outbox',async()=>{
  const first=fixture();
  const withdraw=first.adapter.withdraw;
  first.adapter.withdraw=command=>{const result=withdraw(command);first.share.nativeVersion=randomUUID();return result;};
  await assert.rejects(proveJ6ShareWithdrawal(first.scope,first.adapter),/J6_C_INDEPENDENT_SCOPE_DRIFT/);
  assert.deepEqual(first.records,[]);
  const second=fixture();
  const revoke=second.adapter.revoke;
  second.adapter.revoke=command=>{const result=revoke(command);second.publication.outboxSHA=sha256('bad extra event');return result;};
  await assert.rejects(proveJ6ShareWithdrawal(second.scope,second.adapter),/J6_C_SHARE_REVOKE_CHANGED_PUBLICATION_OR_OUTBOX/);
  assert.deepEqual(second.records,[]);
});

test('J6-C independent SQL binds the private PDF version and excludes token material',async()=>{
  const {scope,adapter,publication,share}=fixture();
  let observations=0;
  const run='j6-c-0123456789abcdef';
  adapter.observe=bindJ6NativeShareObservation({run,port:55478,identity:'1'.repeat(64),
    take:cost=>{assert.deepEqual(cost,{sql:1});observations++;},
    query(sql){
      assert.match(sql,/^BEGIN READ ONLY;/);
      assert.match(sql,/JOIN site_private.s49_ready_files/);
      assert.match(sql,/o.version=s.native_version::text/);
      assert.match(sql,/current_setting\('j1a.run',true\)='j6-c-0123456789abcdef'/);
      assert.doesNotMatch(sql,/\b(?:token_digest|memo)\b/);
      return JSON.stringify({guard:true,publication,share});
    }});
  await proveJ6ShareWithdrawal(scope,adapter);
  assert.equal(observations,3);
  const drifted=bindJ6NativeShareObservation({run,port:55478,identity:'1'.repeat(64),take:()=>{},
    query:()=>JSON.stringify({guard:false,publication,share})});
  await assert.rejects(drifted(scope.siteId,scope.shareId),/J6_C_NATIVE_SHARE_TARGET_DRIFT/);
});
