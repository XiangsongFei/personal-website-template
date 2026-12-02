import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {proveJ6ShareWithdrawal} from '../scripts/j6/share-withdrawal-evidence.mjs';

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
