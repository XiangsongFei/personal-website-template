import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {sha256} from '../j1-a/inputs.mjs';

const safeDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

// This driver uses the existing owner, recipient and independent PostgreSQL
// adapters from the same run. Only redacted identities and digests are saved.
export async function proveJ6ShareWithdrawal({siteId,shareId,assetId,nativeVersion,expectedBytes,withdrawKey,revokeKey},
  {observe,withdraw,revoke,recipient,record}){
  assert.ok([siteId,shareId,assetId,nativeVersion,withdrawKey,revokeKey].every(uuid)&&withdrawKey!==revokeKey,
    'J6_C_SHARE_SCOPE');
  assert.ok(Buffer.isBuffer(expectedBytes)&&expectedBytes.length>0&&expectedBytes.length<=5*1024*1024,
    'J6_C_NATIVE_PDF_BYTES');
  const evidence={siteId,shareId,assetId,nativeVersion,sha256:sha256(expectedBytes),size:expectedBytes.length};
  const read=async()=>{
    const value=await observe(siteId,shareId);
    const published=value?.publication,share=value?.share;
    assert.ok(published?.siteId===siteId&&share?.shareId===shareId&&share.assetId===assetId&&share.nativeVersion===nativeVersion&&
      share.sha256===evidence.sha256&&share.size===evidence.size&&safeDigest(published.outboxSHA),'J6_C_INDEPENDENT_SCOPE_DRIFT');
    assert.ok(Number.isSafeInteger(published.revision)&&published.revision>0&&
      (published.snapshotId===null||uuid(published.snapshotId)),'J6_C_PUBLICATION_REVISION');
    const expiresAt=Date.parse(share.expiresAt),revokedAt=share.revokedAt===null?null:Date.parse(share.revokedAt);
    assert.ok(Number.isFinite(expiresAt)&&(revokedAt===null||Number.isFinite(revokedAt)),'J6_C_SHARE_TIME');
    return {publication:{siteId,revision:published.revision,snapshotId:published.snapshotId,outboxSHA:published.outboxSHA},
      share:{shareId,assetId,nativeVersion,expiresAt,revokedAt}};
  };
  async function bytes(method,headers,status){
    const result=await recipient({method,headers});
    assert.equal(result.status,status,'J6_C_RECIPIENT_'+method);
    assert.ok(/\bno-store\b/.test(result.headers.get('cache-control')??''),'J6_C_RECIPIENT_CACHE');
    if(status===200){
      assert.ok(result.headers.get('content-type')==='application/pdf'&&
        result.headers.get('content-length')===String(evidence.size),'J6_C_RECIPIENT_PDF_HEADERS');
    }
    return Buffer.from(await result.arrayBuffer());
  }
  const before=await read();
  assert.ok(uuid(before.publication.snapshotId)&&before.share.revokedAt===null,'J6_C_PUBLISHED_AND_SHARE_LIVE');
  assert.ok((await bytes('GET',{},200)).equals(expectedBytes),'J6_C_BYTES_BEFORE_PUBLIC_WITHDRAWAL');
  const withdrawal=await withdraw({siteId,requestId:withdrawKey,publicationRevision:before.publication.revision});
  assert.ok(withdrawal?.requestId===withdrawKey&&withdrawal.revision===before.publication.revision+1&&withdrawal.snapshotId===null,
    'J6_C_PUBLIC_WITHDRAW_RECEIPT');
  const afterWithdraw=await read();
  assert.deepEqual([afterWithdraw.publication.revision,afterWithdraw.publication.snapshotId],[withdrawal.revision,null]);
  assert.notEqual(afterWithdraw.publication.outboxSHA,before.publication.outboxSHA,'J6_C_PUBLIC_WITHDRAW_OUTBOX');
  assert.deepEqual(afterWithdraw.share,before.share,'J6_C_PUBLIC_WITHDRAW_CHANGED_PRIVATE_SHARE');
  assert.ok((await bytes('GET',{},200)).equals(expectedBytes),'J6_C_BYTES_AFTER_PUBLIC_WITHDRAWAL');
  assert.equal((await bytes('HEAD',{},200)).length,0);
  assert.equal((await bytes('GET',{Range:'bytes=0-10'},416)).length,0);
  const revocation=await revoke({siteId,shareId,requestId:revokeKey});
  assert.ok(revocation?.requestId===revokeKey&&revocation.shareId===shareId&&
    Number.isFinite(Date.parse(revocation.revokedAt)),'J6_C_PRIVATE_REVOKE_RECEIPT');
  const afterRevoke=await read();
  assert.deepEqual(afterRevoke.publication,afterWithdraw.publication,'J6_C_SHARE_REVOKE_CHANGED_PUBLICATION_OR_OUTBOX');
  assert.deepEqual(afterRevoke.share,{...afterWithdraw.share,revokedAt:Date.parse(revocation.revokedAt)},'J6_C_REVOKE_READBACK');
  assert.equal((await bytes('GET',{},410)).length,0);
  assert.equal((await bytes('HEAD',{},410)).length,0);
  const verified={...evidence,withdrawKey,revokeKey,publicationRevision:withdrawal.revision,rangeDenied:true,revocationDenied:true};
  await record(verified);
  return verified;
}
