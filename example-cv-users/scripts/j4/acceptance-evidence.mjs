import assert from 'node:assert/strict';

export function verifyJ4NativeEvidence(events,inputs){
  const all=key=>events.flatMap(row=>Object.hasOwn(row,key)?[row[key]]:[]);
  function once(key){
    const found=all(key);
    assert.equal(found.length,1,'J4_EXPECTED_EVIDENCE_'+key.toUpperCase());
    return found[0];
  }
  const qualification=once('observed');
  assert.ok(qualification.gatesClosed&&qualification.receipts===2&&qualification.liveSessions===3,'J4_EVIDENCE_CLOSED_QUALIFICATION');
  const uploads=all('sealedUpload');
  assert.deepEqual(uploads.map(row=>row.originalKey),inputs.fileKeys.uploads,'J4_EVIDENCE_UPLOAD_KEYS');
  assert.deepEqual(uploads.map(row=>row.kind),['avatar','image','pdf-zh','pdf-en','avatar','pdf-zh'],'J4_EVIDENCE_UPLOAD_KINDS');
  assert.ok(uploads.every(row=>row.pendingDenied&&row.otherSiteDenied&&row.nativeVersion&&row.sha256),'J4_EVIDENCE_NATIVE_UPLOADS');
  const references=all('reference');
  assert.deepEqual(references.map(row=>row.requestId),inputs.fileKeys.references.slice(0,6),'J4_EVIDENCE_REFERENCE_KEYS');
  assert.ok(references.every(row=>row.audit&&row.receipt),'J4_EVIDENCE_REFERENCE_RECEIPTS');
  const rejected=all('rejectedReference');
  assert.deepEqual(rejected.map(row=>row.requestId),inputs.fileKeys.references.slice(6,8),'J4_EVIDENCE_REJECTED_KEYS');
  assert.deepEqual(rejected.map(row=>row.status),[409,404],'J4_EVIDENCE_REFERENCE_REJECTIONS');
  assert.equal(once('sourceReplay').requestId,inputs.fileKeys.references[0],'J4_EVIDENCE_REFERENCE_REPLAY');
  const unlink=once('confirmedUnlink');
  assert.equal(unlink.request,inputs.fileKeys.references[8],'J4_EVIDENCE_UNLINK_KEY');
  assert.deepEqual(unlink.database,{assetId:null,revision:7},'J4_EVIDENCE_UNLINK_STATE');
  assert.equal(unlink.state,'COMMITTED_ORIGINAL_KEY','J4_EVIDENCE_UNLINK_RECEIPT');
  assert.deepEqual(all('sourcePreviewBrowser').map(row=>row.kind),['chrome','safari'],'J4_EVIDENCE_SOURCE_BROWSERS');
  const archive=once('sourceArchive');
  assert.equal(archive.files.count,6,'J4_EVIDENCE_ARCHIVE_BYTES');
  const restored=once('restoredBytes');
  assert.deepEqual(restored,{count:archive.files.count,sha256:archive.files.sha256},'J4_EVIDENCE_ARCHIVED_RESTORE');
  const reads=once('restoredNativeReads');
  assert.equal(reads.fileReads.length,6,'J4_EVIDENCE_RESTORED_NATIVE_READS');
  assert.deepEqual(new Map(reads.fileReads.map(row=>[row.assetId,row.nativeVersion])),
    new Map(uploads.map(row=>[row.assetId,row.nativeVersion])),'J4_EVIDENCE_RESTORED_VERSIONS');
  assert.deepEqual([reads.oldSourceToken,reads.crossSite,reads.writeClosed,reads.revokedWithLiveSession],[401,404,404,403],
    'J4_EVIDENCE_RESTORED_AUTHORIZATION');
  assert.ok(reads.expiredWithLiveGrant?.sessionExpired&&reads.expiredWithLiveGrant?.grantActive,'J4_EVIDENCE_SESSION_EXPIRY');
  const browsers=all('restoredBrowser');
  assert.deepEqual(browsers.map(row=>row.kind),['chrome','safari'],'J4_EVIDENCE_RESTORE_BROWSERS');
  const pdfs=uploads.filter(row=>row.kind.startsWith('pdf'));
  const pdfBytes=pdfs.map(row=>row.sha256).sort();
  for(const [browser,methods] of [[browsers[0],['browser-download']],
    [browsers[1],['native-Safari-Blob','native-Safari-system-file']]]){
    assert.ok(browser.passed);
    for(const method of methods)assert.deepEqual(browser.downloads.filter(row=>row.method===method)
      .map(row=>row.sha256).sort(),pdfBytes,'J4_EVIDENCE_DOWNLOAD_BYTES_'+method);
  }
  assert.equal(once('restoredCatalogUnchanged'),true);
  assert.equal(once('sourceClosed').verified,true);
  assert.equal(once('restoreClosed').verified,true);
  assert.equal(once('sourceCloseWindow').withinLimit,true,'J4_EVIDENCE_SOURCE_CLOSE_WINDOW');
  assert.equal(once('restoreCloseWindow').withinLimit,true,'J4_EVIDENCE_RESTORE_CLOSE_WINDOW');
}
