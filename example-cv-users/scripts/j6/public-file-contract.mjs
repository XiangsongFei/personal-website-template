import {assetId,assetLimit,assetMime,slotKind} from '../../lib/assets/contract.ts';
import {sha256} from '../../lib/business/protocol.mjs';

function publishedFile(current,locator){
  const {origin,snapshotId,publicationRevision,referenceId}=locator;
  if(!current||current.origin!==origin||current.pointer?.snapshotId!==snapshotId||
    current.pointer.revision!==publicationRevision||current.snapshot?.id!==snapshotId||
    current.snapshot.siteId!==current.siteId||!assetId(current.siteId))return;
  const matches=current.snapshot.publicFiles?.filter(file=>file.referenceId===referenceId);
  if(matches?.length!==1)return;
  const {siteId,slot,assetId:asset,version,sha256:digest,size}=matches[0];
  const kind=slotKind(slot);
  if(siteId!==current.siteId||!kind||!assetId(asset)||!assetId(version)||
    typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)||
    !Number.isSafeInteger(size)||size<1||size>assetLimit(kind))return;
  return {siteId,asset,version,digest,size,slot,kind};
}

// Offline contract. The adapter must resolve the live verified address and
// read only the requested native version, with no mutable draft fallback.
export async function readJ6PublishedFile(locator,adapter){
  try{
    if(!locator||typeof locator!=='object'||Array.isArray(locator))return null;
    const {origin,snapshotId,publicationRevision,referenceId}=locator;
    if(typeof origin!=='string'||!assetId(snapshotId)||!assetId(referenceId)||
      !Number.isSafeInteger(publicationRevision)||publicationRevision<1)return null;
    const url=new URL(origin);
    if(url.protocol!=='https:'||url.origin!==origin)return null;
    const expected={origin,snapshotId,publicationRevision,referenceId};
    const {readCurrentVerifiedAddress,readPinnedVersion}=adapter;
    const before=publishedFile(await readCurrentVerifiedAddress(origin),expected);
    if(!before)return null;
    const input=await readPinnedVersion({...before});
    if(!(input instanceof Uint8Array)||input.byteLength!==before.size)return null;
    const bytes=Uint8Array.from(input);
    if(await sha256(bytes)!==before.digest)return null;

    // Withdrawal or replacement during the byte read defeats the old locator.
    const after=publishedFile(await readCurrentVerifiedAddress(origin),expected);
    if(!after||Object.keys(before).some(key=>before[key]!==after[key]))return null;
    return {bytes,mime:assetMime(before.kind),cacheControl:'no-store'};
  }catch{return null;}
}
