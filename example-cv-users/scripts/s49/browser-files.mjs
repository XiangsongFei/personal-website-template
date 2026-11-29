import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {fixturePdf,fixturePng,fixtureReplacementPng} from '../../tests/fixtures/private-assets.mjs';
import {uuid} from '../../lib/business/protocol.mjs';
import {openS49Browser} from './browser.mjs';
import {localWorkerRequest} from './first-png.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const loaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===(arguments[1]??96)&&i.src.startsWith("blob:"))';

export async function verifySeparatePdfs({stage,readOnly,saveEvidence}){
  const {aliceBrowser,ownerHeaders,bobHeaders,usersWorker,budget}=stage;
  const {origin}=usersWorker;
  const [pdfZh,pdfEn]=await Promise.all([
    fixturePdf(false,'S4.9 Chinese resume fixture'),
    fixturePdf(false,'S4.9 English resume fixture'),
  ]);
  assert.notEqual(hash(pdfZh),hash(pdfEn));
  const cases=[{label:'中文简历 PDF',name:'本机验收中文简历.pdf',kind:'pdf-zh',pdf:pdfZh},
    {label:'英文简历 PDF',name:'Local acceptance resume.pdf',kind:'pdf-en',pdf:pdfEn}];
  for(const row of cases){
    await aliceBrowser.attach('上传 '+row.label,row.pdf,row.name,'application/pdf');
    await aliceBrowser.selectFile(row.name);
    await aliceBrowser.ready('return [...document.querySelectorAll(".private-assets-slot")].some(s=>s.getAttribute("aria-label")===arguments[0]&&s.querySelector("button")?.textContent==="私有下载")',row.label);
  }
  const catalogResponse=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(catalogResponse.status,200);
  const catalog=JSON.parse(catalogResponse.body.toString('utf8'));
  const ids=new Set();
  const evidence=[];
  for(const {kind,name,label,pdf} of cases){
    const file=catalog.files.find(item=>item.kind===kind&&item.name===name);
    assert.equal(file?.state,'ready');
    assert.equal(catalog.references[kind],file.id);
    assert.equal(file.sha256,hash(pdf));
    ids.add(file.id);
    const route='/api/files/'+file.id+'/content';
    const valid=await aliceBrowser.native.privateDownload(label,file.id);
    assert.equal(valid.name,name);
    assert.equal(valid.status,200);
    assert.equal(valid.headers['content-type'],'application/pdf');
    assert.match(valid.headers['content-disposition'],/^attachment/);
    assert.match(valid.headers['content-security-policy'],/^sandbox/);
    assert.match(valid.headers['cache-control'],/no-store/);
    assert.deepEqual(valid.bytes,Buffer.from(pdf));
    assert.equal((await localWorkerRequest(origin,route,{headers:bobHeaders})).status,404);
    assert.equal((await localWorkerRequest(origin,route)).status,401);
    evidence.push({kind,id:file.id,bytes:pdf.length,sha256:hash(pdf),attachment:true});
  }
  assert.equal(ids.size,2);
  budget.take('independentSqlObservations');
  const result=JSON.parse(readOnly(`SELECT json_agg(json_build_object('kind',f.kind,'asset',f.asset_id,
    'ready',r.state,'version',v.native_version,'nativeVersion',o.version,'sha256',f.sha256,'sealProofHash',v.verifier_sha256) ORDER BY f.kind)
    FROM site_private.s49_files f
    JOIN site_private.s49_ready_files v ON (v.site_id,v.asset_id)=(f.site_id,f.asset_id)
    JOIN site_private.s49_file_receipts r ON (r.site_id,r.request_id)=(v.site_id,v.upload_request_id)
    JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.name=
      f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.pdf'
    WHERE f.kind IN ('pdf-zh','pdf-en') AND o.archived_at IS NULL AND NOT o.is_delete_marker;`));
  assert.equal(result.length,2);
  assert.notEqual(result[0].version,result[1].version);
  for(const row of result){
    const download=evidence.find(file=>file.kind===row.kind);
    assert.equal(row.asset,download.id);
    assert.equal(row.version,row.nativeVersion);
    assert.equal(row.sha256,download.sha256);
    assert.match(row.sealProofHash,/^[a-f0-9]{64}$/);
    assert.equal(row.ready,'ready');
  }
  await aliceBrowser.screenshot('real-separate-pdf');
  saveEvidence('pdf',{downloads:evidence,postgres:result});
  return {pdf:pdfZh};
}

export async function replacePdfFromBrowser({browser,origin,ownerHeaders,originalBytes}){
  async function catalog(){
    const reply=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
    assert.equal(reply.status,200);
    return JSON.parse(reply.body.toString('utf8'));
  }
  const before=await catalog();
  const original=before.references['pdf-zh'], english=before.references['pdf-en'];
  assert.ok([original,english,before.siteId].every(uuid)&&original!==english);
  const name='更新后的中文简历.pdf';
  const bytes=Buffer.from(await fixturePdf(false,'S4.9 Revised Chinese résumé'));
  assert.notEqual(hash(bytes),hash(originalBytes));
  await browser.attach('上传 中文简历 PDF',bytes,name,'application/pdf');
  await browser.selectFile(name);

  // Recover the fresh reference from the actual page and verify it again on reload.
  const chosen='return [...document.querySelectorAll(".private-assets-slot")].some(s=>s.getAttribute("aria-label")==="中文简历 PDF"&&s.querySelector("select")?.selectedOptions[0]?.textContent===arguments[0]&&!s.querySelector("select").disabled)';
  await browser.ready(chosen,name);
  const after=await catalog();
  const replacement=after.references['pdf-zh'];
  assert.ok(uuid(replacement)&&replacement!==original&&replacement!==english);
  assert.equal(after.siteId,before.siteId);
  assert.ok(Number.isSafeInteger(before.revision)&&Number.isSafeInteger(after.revision));
  assert.equal(after.revision,before.revision+1);
  assert.deepEqual(after.references,{...before.references,'pdf-zh':replacement});
  assert.equal(after.files.find(file=>file.id===replacement)?.sha256,hash(bytes));

  const staleKey=randomUUID();
  const stale=await localWorkerRequest(origin,'/api/files/reference',{method:'POST',headers:{...ownerHeaders,
    origin,'content-type':'application/json'},body:JSON.stringify({
      requestId:staleKey,slot:'pdf-zh',assetId:original,expectedRevision:before.revision,
    })});
  assert.equal(stale.status,409);
  assert.equal(JSON.parse(stale.body.toString('utf8')).code,'ASSET_CONFLICT');
  const persisted=await catalog();
  assert.equal(persisted.revision,after.revision);
  assert.deepEqual(persisted.references,after.references);
  await browser.native.navigate('/dashboard/files');
  await browser.ready(chosen,name);
  const download=await browser.native.privateDownload('中文简历 PDF',replacement);
  assert.equal(download.name,name);
  assert.equal(download.status,200);
  assert.match(download.headers['content-disposition'],/^attachment/);
  assert.match(download.headers['content-security-policy'],/^sandbox/);
  assert.match(download.headers['cache-control'],/no-store/);
  assert.deepEqual(download.bytes,bytes);

  const previous=await localWorkerRequest(origin,'/api/files/'+original+'/content',{headers:ownerHeaders});
  assert.equal(previous.status,200);
  assert.deepEqual(previous.body,Buffer.from(originalBytes));
  return {siteId:before.siteId,original,english,replacement,staleKey,revision:after.revision,
    newHash:hash(bytes),oldHash:hash(originalBytes),staleStatus:stale.status};
}

export async function verifyPdfReplacement({stage,readOnly,saveEvidence,originalBytes}){
  const {aliceBrowser,ownerHeaders,usersWorker,budget}=stage;
  const observed=await replacePdfFromBrowser({browser:aliceBrowser,origin:usersWorker.origin,ownerHeaders,originalBytes});
  const {siteId,original,replacement,staleKey}=observed;
  budget.take('independentSqlObservations');
  const history=JSON.parse(readOnly(`SELECT json_build_object(
    'references',(SELECT array_agg(asset_id ORDER BY revision) FROM site_private.s49_file_revisions
      WHERE site_id='${siteId}' AND slot='pdf-zh'),
    'assets',(SELECT jsonb_object_agg(f.asset_id,jsonb_build_object('hash',f.sha256,'sealProofHash',ready.verifier_sha256,'version',obj.version))
      FROM site_private.s49_files f JOIN site_private.s49_ready_files ready USING(site_id,asset_id)
      JOIN storage.objects obj ON obj.bucket_id='users-site-assets-private'
        AND obj.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.pdf'
        AND obj.version=ready.native_version::text
      WHERE f.site_id='${siteId}' AND f.asset_id IN ('${original}','${replacement}')
        AND obj.archived_at IS NULL AND NOT obj.is_delete_marker),
    'staleRecorded',EXISTS(SELECT FROM site_private.s49_file_operations WHERE site_id='${siteId}' AND request_id='${staleKey}'),
    'revisionAudited',EXISTS(SELECT FROM site_private.s49_file_audit WHERE site_id='${siteId}' AND revision=${observed.revision}));`));
  assert.deepEqual(history.references,[original,replacement]);
  assert.equal(history.staleRecorded,false);
  assert.equal(history.revisionAudited,true);
  assert.equal(history.assets[original]?.hash,observed.oldHash);
  assert.equal(history.assets[replacement]?.hash,observed.newHash);
  assert.match(history.assets[original].sealProofHash,/^[a-f0-9]{64}$/);
  assert.match(history.assets[replacement].sealProofHash,/^[a-f0-9]{64}$/);
  const versions=[history.assets[original].version,history.assets[replacement].version];
  assert.ok(versions.every(uuid)&&versions[0]!==versions[1]);
  await aliceBrowser.screenshot('real-replaced-pdf');
  saveEvidence('pdfReplacement',{...observed,postgres:history});
}

export async function readSafariAvatar({stage,output,cleanupTasks,saveEvidence,safariDriver}){
  const {aliceBrowser,usersWorker,png}=stage;
  const {origin}=usersWorker;
  const safari=await openS49Browser({kind:'safari',origin,evidence:join(output,'screenshots'),safariDriver});
  cleanupTasks.push(()=>safari.close());
  const cookies=(await aliceBrowser.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'));
  assert.ok(cookies.length);
  await safari.native.setCookies(cookies);
  await safari.native.navigate('/dashboard/files');
  await safari.ready(loaded,'验收头像 · S4.9.png');
  await safari.screenshot('real-original-avatar');
  saveEvidence('safariAvatarRead',{browser:safari.native.info,asset:png.asset});
  return safari;
}

export async function verifySafariAvatar({stage,safari,readOnly,saveEvidence,screenshotPrefix='real'}){
  const {ownerHeaders,usersWorker,png,budget}=stage;
  const {origin}=usersWorker;
  const name='Safari 替换头像.png';
  await safari.attach('上传 头像',fixtureReplacementPng,name,'image/png');
  await safari.selectFile(name);
  await safari.ready(loaded,name,48);
  await safari.screenshot(screenshotPrefix+'-portrait-replaced');
  await safari.native.navigate('/dashboard/editor#profile');
  await safari.native.reload();
  await safari.ready('return [...document.querySelectorAll(".editor-preview img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===48)');
  await safari.click('.dashboard-header .dashboard-preview-button');
  await safari.ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===48)');
  await safari.screenshot(screenshotPrefix+'-portrait-preview');

  const catalogReply=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(catalogReply.status,200);
  const catalog=JSON.parse(catalogReply.body.toString('utf8'));
  const replacement=catalog.files.find(file=>file.name===name&&file.kind==='avatar');
  assert.ok(replacement.id!==png.asset&&catalog.references.avatar===replacement.id);
  assert.equal(replacement.sha256,hash(fixtureReplacementPng));
  const latest=await localWorkerRequest(origin,'/api/files/'+replacement.id+'/content',{headers:ownerHeaders});
  assert.equal(latest.status,200,'S49_SAFARI_REPLACEMENT_READ');
  assert.match(latest.headers['cache-control'],/no-store/);
  assert.deepEqual(latest.body,fixtureReplacementPng,'S49_SAFARI_REPLACEMENT_BYTES');
  const preview={source:'current',asset:replacement.id,revision:catalog.revision,expectedWidth:48};
  saveEvidence('safariPreviewVersion',preview);
  await safari.click('dialog[open] .site-preview-close');
  await safari.ready('return !document.querySelector("dialog[open]")');
  await safari.ready(loaded,name,48);
  await safari.exec(
    `return [...document.querySelectorAll('.private-assets-slot[aria-label="头像"] button')].find(e=>e.textContent==="移除引用").click()`,
  );
  await safari.ready(`return !document.querySelector('.private-assets-slot[aria-label="头像"] img.private-asset-image') && document.body.textContent.includes('文件目录已核对')`);
  await safari.native.reload();
  await safari.ready(`return document.body.textContent.includes('文件目录已核对') &&
    !document.querySelector('.private-assets-slot[aria-label="头像"] img.private-asset-image')`);
  const current=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(current.status,200);
  const removed=JSON.parse(current.body.toString('utf8'));
  assert.equal(removed.references.avatar,undefined);
  assert.equal(removed.revision,catalog.revision+1);
  await safari.screenshot(screenshotPrefix+'-portrait-removed');
  budget.take('independentSqlObservations');
  const history=JSON.parse(readOnly(`SELECT json_build_object(
    'references',(SELECT array_agg(asset_id ORDER BY revision) FROM site_private.s49_file_revisions WHERE slot='avatar'),
    'versions',(SELECT jsonb_object_agg(i.asset_id,jsonb_build_object('version',o.version,'sha256',i.sha256))
      FROM site_private.s49_files i JOIN site_private.s49_ready_files z USING(site_id,asset_id)
      JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.archived_at IS NULL AND NOT o.is_delete_marker
        AND o.version=z.native_version::text AND o.name=i.site_id::text||'/'||i.asset_id::text||'/'||i.object_version::text||'.png'
      WHERE i.site_id=f.site_id AND i.asset_id IN (f.asset_id,g.asset_id)),
    'receipts',(SELECT jsonb_agg(jsonb_build_object('key',r.request_id,'revision',r.revision,'state',r.state) ORDER BY r.revision)
      FROM site_private.s49_file_revisions v JOIN site_private.s49_file_receipts r USING(site_id,request_id)
      WHERE v.site_id=f.site_id AND v.slot='avatar'))
    FROM site_private.s49_files f CROSS JOIN site_private.s49_files g WHERE f.asset_id='${png.asset}' AND g.asset_id='${replacement.id}';`));
  assert.deepEqual(history.references,[png.asset,replacement.id,null]);
  const original=history.versions[png.asset], newest=history.versions[replacement.id];
  assert.ok(uuid(original.version)&&uuid(newest.version)&&original.version!==newest.version);
  assert.equal(original.sha256,hash(fixturePng));
  assert.equal(newest.sha256,hash(fixtureReplacementPng));
  assert.equal(history.receipts.length,3);
  assert.equal(new Set(history.receipts.map(row=>row.key)).size,3);
  assert.ok(history.receipts.every(row=>uuid(row.key)&&row.state==='ready'));
  assert.deepEqual(history.receipts.slice(-2).map(row=>row.revision),[catalog.revision,removed.revision]);
  const old=await localWorkerRequest(origin,'/api/files/'+png.asset+'/content',{headers:ownerHeaders});
  assert.equal(old.status,200);
  assert.deepEqual(old.body,fixturePng);
  saveEvidence('safariAvatar',{browser:safari.native.info,original:png.asset,replacement:replacement.id,
    history,oldHttp:old.status,preview,refreshed:true});
}

export async function verifySafariAccountSwitch({stage,safari,saveEvidence,verifyEndedSession}){
  const {bobBrowser,ownerHeaders,usersWorker,png}=stage;
  const {origin}=usersWorker;
  await safari.exec(`void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},
    body:'{}'}).then(response=>{if(response.ok)location.assign('/login');});`);
  await safari.ready('return location.pathname==="/login"');
  let logoutProof;
  if(verifyEndedSession) logoutProof=await verifyEndedSession();
  else{
    const old=await localWorkerRequest(origin,'/api/files/'+png.asset+'/content',{headers:ownerHeaders});
    assert.ok([401,403].includes(old.status),'S49_SAFARI_LOGGED_OUT_OWNER_READ');
    assert.match(old.headers['cache-control'],/no-store/);
    logoutProof={oldOwnerStatus:old.status};
  }

  const bobCookies=(await bobBrowser.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'));
  assert.ok(bobCookies.length);
  await safari.native.setCookies(bobCookies);
  await safari.native.navigate('/dashboard/files');
  await safari.ready('return document.body.textContent.includes("文件目录已核对")');
  assert.equal(await safari.exec('return document.querySelectorAll(".private-assets-list li,img.private-asset-image").length'),0);
  assert.equal(await safari.exec('return Object.keys(sessionStorage).some(key=>key.startsWith("ecv-private-file-operation:"))'),false);
  saveEvidence('safariAccountSwitch',{browser:safari.native.info,logout:true,...logoutProof,bobFiles:0,pending:false});
}
