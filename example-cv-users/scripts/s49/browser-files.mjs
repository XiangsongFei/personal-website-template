import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fixturePdf,fixturePng} from '../../tests/fixtures/private-assets.mjs';
import {openS49Browser} from './browser.mjs';
import {localWorkerRequest} from './first-png.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const loaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96&&i.src.startsWith("blob:"))';

export async function verifySeparatePdfs({stage,readOnly,saveEvidence}){
  const {aliceBrowser,ownerHeaders,bobHeaders,usersWorker,budget}=stage;
  const {origin}=usersWorker;
  const pdf=await fixturePdf();
  const cases=[{label:'中文简历 PDF',name:'本机验收中文简历.pdf',kind:'pdf-zh'},
    {label:'英文简历 PDF',name:'Local acceptance resume.pdf',kind:'pdf-en'}];
  for(const row of cases){
    await aliceBrowser.attach('上传 '+row.label,pdf,row.name,'application/pdf');
    await aliceBrowser.selectFile(row.name);
    await aliceBrowser.ready('return [...document.querySelectorAll(".private-assets-slot")].some(s=>s.getAttribute("aria-label")===arguments[0]&&s.querySelector("button")?.textContent==="私有下载")',row.label);
    const download=await aliceBrowser.native.privateDownload(row.label);
    assert.equal(download.name,row.name);
    assert.deepEqual(download.bytes,pdf);
  }
  const catalogResponse=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(catalogResponse.status,200);
  const catalog=JSON.parse(catalogResponse.body.toString('utf8'));
  const ids=new Set();
  const evidence=[];
  for(const {kind,name} of cases){
    const file=catalog.files.find(item=>item.kind===kind&&item.name===name);
    assert.equal(file?.state,'ready');
    assert.equal(catalog.references[kind],file.id);
    assert.equal(file.sha256,hash(pdf));
    ids.add(file.id);
    const route='/api/files/'+file.id+'/content';
    const valid=await localWorkerRequest(origin,route,{headers:ownerHeaders});
    assert.equal(valid.status,200);
    assert.equal(valid.headers['content-type'],'application/pdf');
    assert.match(valid.headers['content-disposition'],/^attachment/);
    assert.match(valid.headers['content-security-policy'],/^sandbox/);
    assert.match(valid.headers['cache-control'],/no-store/);
    assert.deepEqual(valid.body,pdf);
    assert.equal((await localWorkerRequest(origin,route,{headers:bobHeaders})).status,404);
    assert.equal((await localWorkerRequest(origin,route)).status,401);
    evidence.push({kind,id:file.id,bytes:pdf.length,sha256:hash(pdf),attachment:true});
  }
  assert.equal(ids.size,2);
  budget.take('independentSqlObservations');
  const result=JSON.parse(readOnly(`SELECT json_agg(json_build_object('kind',f.kind,'asset',f.asset_id,
    'ready',r.state,'version',v.native_version,'nativeVersion',o.version,'sha256',v.verifier_sha256) ORDER BY f.kind)
    FROM site_private.s49_files f
    JOIN site_private.s49_ready_files v ON (v.site_id,v.asset_id)=(f.site_id,f.asset_id)
    JOIN site_private.s49_file_receipts r ON (r.site_id,r.request_id)=(v.site_id,v.upload_request_id)
    JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.name=
      f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.pdf'
    WHERE f.kind IN ('pdf-zh','pdf-en') AND o.archived_at IS NULL AND NOT o.is_delete_marker;`));
  assert.equal(result.length,2);
  assert.notEqual(result[0].version,result[1].version);
  for(const row of result){
    assert.equal(row.asset,evidence.find(file=>file.kind===row.kind).id);
    assert.equal(row.version,row.nativeVersion);
    assert.equal(row.sha256,hash(pdf));
    assert.equal(row.ready,'ready');
  }
  await aliceBrowser.screenshot('real-separate-pdf');
  saveEvidence('pdf',{downloads:evidence,postgres:result});
}

export async function verifySafariAvatar({stage,output,cleanupTasks,saveEvidence,safariDriver,readOnly}){
  const {aliceBrowser,ownerHeaders,usersWorker,png,budget}=stage;
  const {origin}=usersWorker;
  const safari=await openS49Browser({kind:'safari',origin,evidence:join(output,'screenshots'),safariDriver});
  cleanupTasks.push(()=>safari.close());
  const cookies=(await aliceBrowser.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session'));
  assert.ok(cookies.length);
  await safari.native.setCookies(cookies);
  await safari.native.navigate('/dashboard/files');
  await safari.ready(loaded,'验收头像 · S4.9.png');

  const name='Safari 替换头像.png';
  await safari.attach('上传 头像',fixturePng,name,'image/png');
  await safari.selectFile(name);
  await safari.ready(loaded,name);
  await safari.screenshot('real-portrait-replaced');
  await safari.native.navigate('/dashboard/editor#profile');
  await safari.ready('return !!document.querySelector(".editor-preview img.private-asset-image")');
  await safari.click('.dashboard-header .dashboard-preview-button');
  await safari.ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===96)');
  await safari.screenshot('real-portrait-preview');

  const catalogReply=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(catalogReply.status,200);
  const catalog=JSON.parse(catalogReply.body.toString('utf8'));
  const replacement=catalog.files.find(file=>file.name===name&&file.kind==='avatar');
  assert.ok(replacement.id!==png.asset&&catalog.references.avatar===replacement.id);
  await safari.native.navigate('/dashboard/files');
  await safari.ready(loaded,name);
  await safari.exec(
    `return [...document.querySelectorAll('.private-assets-slot[aria-label="头像"] button')].find(e=>e.textContent==="移除引用").click()`,
  );
  await safari.ready(`return !document.querySelector('.private-assets-slot[aria-label="头像"] img.private-asset-image') && document.body.textContent.includes('文件目录已核对')`);
  const current=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(current.status,200);
  assert.equal(JSON.parse(current.body.toString('utf8')).references.avatar,undefined);
  budget.take('independentSqlObservations');
  const history=JSON.parse(readOnly(`SELECT json_build_object(
    'references',(SELECT array_agg(asset_id ORDER BY revision) FROM site_private.s49_file_revisions WHERE slot='avatar'),
    'nativeObjects',(SELECT count(*) FROM storage.objects WHERE bucket_id='users-site-assets-private'
      AND NOT is_delete_marker AND archived_at IS NULL AND (name LIKE '%/'||f.asset_id::text||'/%' OR name LIKE '%/'||g.asset_id::text||'/%')))
    FROM site_private.s49_files f CROSS JOIN site_private.s49_files g WHERE f.asset_id='${png.asset}' AND g.asset_id='${replacement.id}';`));
  assert.deepEqual(history,{references:[png.asset,replacement.id,null],nativeObjects:2});
  const old=await localWorkerRequest(origin,'/api/files/'+png.asset+'/content',{headers:ownerHeaders});
  assert.equal(old.status,200);
  assert.deepEqual(old.body,fixturePng);
  saveEvidence('safariAvatar',{browser:safari.native.info,original:png.asset,replacement:replacement.id,history,oldHttp:old.status});
}
