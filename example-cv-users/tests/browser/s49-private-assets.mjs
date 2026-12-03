import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createConnection,createServer} from 'node:net';
import {join} from 'node:path';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePdf,fixturePng,privateAssetsFixture} from '../fixtures/private-assets.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {s49BindingManifest} from '../../scripts/s49/binding-manifest.mjs';
import {replacePdfFromBrowser,verifySafariAvatar} from '../../scripts/s49/browser-files.mjs';
import {createS49Budget} from '../../scripts/s49/budget.mjs';
import {browserFileAuth} from '../../scripts/s49/first-png.mjs';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {captureFileLayout} from '../fixtures/j4-browser-files.mjs';

const kind=process.argv[2];
assert.ok(kind==='chrome'||kind==='safari');
const evidence=process.env.S49_EVIDENCE;
if(evidence)mkdirSync(evidence,{recursive:true,mode:0o700});
const socket=createServer().listen(0,'127.0.0.1');
await once(socket,'listening');
const {port}=socket.address();
await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
const origin='https://localhost:'+port;
const fixture=await introductionRuntime({port,origin,receiptRecovery:true,combinedText:true,
  privateAssets:({textFixture,...options})=>privateAssetsFixture({...options,projectIdsFor:textFixture.projectIds}),
});
let close=()=>{};
let result;
await fixture.mf.ready;
try {
  const browser=await openS49Browser({kind,origin,evidence});
  const {native,exec,ready,click,fill,screenshot,login:signIn,attach,selectFile,close:closeBrowser}=browser;
  close=closeBrowser;
  const login=name=>signIn({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD});
  const portrait='林见山 · 头像.png';
  await login('a');
  await native.navigate('/dashboard/files');
  await attach('上传头像',fixturePng,portrait,'image/png');
  await selectFile(portrait,'avatar');
  const loaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96&&i.src.startsWith("blob:"))';
  await ready(loaded,portrait);
  const pdf=await fixturePdf();
  await attach('上传文件',pdf,'中文简历.pdf','application/pdf','pdf-zh');
  await selectFile('中文简历.pdf','pdf-zh');
  await attach('上传文件',pdf,'Resume.pdf','application/pdf','pdf-en');
  await selectFile('Resume.pdf','pdf-en');
  await ready('return [...document.querySelectorAll(".private-assets-list li")].filter(e=>!e.querySelector(".media-use").textContent.includes("未引用")).length===3');
  if(process.env.S49_VISUAL_PARITY==='1')await captureFileLayout(browser,'files');
  else await screenshot('files');
  if(kind==='chrome'){
    const download=await native.privateDownload('中文简历 PDF');
    assert.equal(download.name,'中文简历.pdf');
    assert.deepEqual(download.bytes,Buffer.from(pdf));
    const ownerHeaders=await browserFileAuth(origin,{native});
    const replacement=await replacePdfFromBrowser({browser:{native,attach,selectFile,ready},origin,ownerHeaders,originalBytes:pdf});
    const owner=fixture.assetFixture.sites.get(fixture.auth.ids.A);
    assert.equal(owner.operations.has(replacement.staleKey),false);
    assert.equal(owner.history.at(-2)['pdf-zh'],replacement.original);
    assert.equal(owner.history.at(-1)['pdf-zh'],replacement.replacement);
    assert.equal(owner.history.at(-1)['pdf-en'],replacement.english);
    await screenshot('replacement-pdf');
  }else{
    await exec(`
      const original=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){
        if(this.href.startsWith('blob:')){
          window.s49Downloaded=this.download;
          HTMLAnchorElement.prototype.click=original;
        }else original.call(this);
      };
      [...document.querySelectorAll('.media-slot button')].find(e=>e.textContent==='下载').click();`);
    await ready('return window.s49Downloaded==="中文简历.pdf"');
  }
  await native.navigate('/dashboard/editor#profile');
  await ready('return !!document.querySelector(".editor-preview img.private-asset-image")');
  await click('.dashboard-header .dashboard-preview-button');
  await ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===96)');
  await screenshot('full-preview');
  await exec(`
    const field=document.querySelector('dialog[open] select');
    field.value='saved';field.dispatchEvent(new Event('change',{bubbles:true}));`);
  await ready('return document.body.textContent.includes("已确认保存的私人草稿")&&[...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===96)');
  await screenshot('saved-preview');
  if(kind==='chrome'){
    const avatarSlot='.media-slot[aria-label="头像"]';
    const other=await native.openTab('/dashboard/files');
    try{
      await other.click(avatarSlot+' button.media-button-subtle');
      await ready('return document.body.textContent.includes("草稿或文件引用版本发生变化，请重新读取")');
      assert.equal(await exec('return document.querySelectorAll("dialog[open] img.private-asset-image").length'),0);
      await screenshot('saved-preview-reference-changed');
      await other.click(avatarSlot+' .media-library-trigger');
      await other.waitFor('.media-library-dialog[open] .media-library-item');
      await other.exec(`const item=[...document.querySelectorAll('.media-library-dialog[open] .media-library-item')]
        .find(button=>button.querySelector('strong')?.textContent===arguments[0]);item.click();`,portrait);
      await other.waitFor(avatarSlot+' img');
    }finally{await other.close();}
  }
  const ownerUid=fixture.auth.ids.A;
  const ownerAssets=fixture.assetFixture.sites.get(ownerUid);
  const savedTextOnly=()=>ready(`const dialog=document.querySelector('dialog[open]');
    return dialog?.querySelector('[role="status"]')?.textContent==='已确认保存的私人草稿'&&
      !!dialog.querySelector('[data-site-section="profile"]')&&!dialog.querySelector('img.private-asset-image');`);
  ownerAssets.revoked=true;
  try{
    await click('.site-preview-retry');
    await savedTextOnly();
    fixture.controls.denied.add(ownerUid);
    await click('.site-preview-retry');
    await ready('return document.body.textContent.includes("当前会话或业务资格无法读取已保存草稿")');
    assert.equal(await exec('return !!document.querySelector(\'dialog[open] [data-site-section="profile"]\')'),false);
  }finally{
    ownerAssets.revoked=false;
    fixture.controls.denied.delete(ownerUid);
  }
  if(kind==='chrome'){
    const first=await native.holdFirstReply('/api/files');
    try{
      try{
        await click('.site-preview-retry');
        const timedOut=new Promise((_,reject)=>{
          setTimeout(()=>reject(Error('Saved preview did not request the first file catalog')),8000).unref();
        });
        assert.equal(await Promise.race([first.upstream,timedOut]),200);
        ownerAssets.revoked=true;
      }finally{first.release();}
      await savedTextOnly();
    }finally{ownerAssets.revoked=false;}
  }
  await click('.site-preview-retry');
  await ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===96)');
  fixture.assetFixture.controls.changedCatalogRead=2;
  await click('.site-preview-retry');
  await ready('return document.body.textContent.includes("草稿或文件引用版本发生变化，请重新读取")');
  assert.equal(await exec('return document.querySelectorAll("dialog[open] img.private-asset-image").length'),0);
  await native.navigate('/dashboard/editor#projects');
  const addProject='.editor-records > button.record-add';
  await ready('const button=document.querySelector(arguments[0]);return button?.textContent.includes("添加项目")&&!button.matches(":disabled")',addProject);
  await click(addProject);
  await ready('return !!document.querySelector(arguments[0])','[data-edit-field="title"][data-edit-locale="zh"]');
  await fill('[data-edit-field="title"][data-edit-locale="zh"]','可访问性地图');
  await fill('[data-edit-field="title"][data-edit-locale="en"]','Accessibility Map');
  async function saveProjects(){
    await ready('return [...document.querySelectorAll(".dashboard button")].some(e=>e.textContent.trim()==="保存草稿"&&!e.disabled)');
    await exec('([...document.querySelectorAll(".dashboard button")].find(e=>e.textContent.trim()==="保存草稿")).click()');
    await ready('return document.body.textContent.includes("已保存草稿。")');
  }
  await saveProjects();
  await ready('return [...document.querySelectorAll("input[type=file]")].some(e=>e.getAttribute("aria-label")==="从设备上传"&&!e.disabled)');
  await attach('从设备上传',fixturePng,'Accessible Map.png','image/png');
  await selectFile('Accessible Map.png');
  await ready(loaded,'Accessible Map.png');

  const siteId=ownerAssets.siteId;
  const [imageProjectId]=fixture.textFixture.projectIds(siteId);
  const slot='project:'+imageProjectId;
  const imageId=ownerAssets.references[slot];
  assert.ok([imageProjectId,imageId].every(uuid));
  const fileRevision=ownerAssets.revision;

  // Rename the imaged record, then add and move a different record ahead of it.
  await fill('[data-edit-field="title"][data-edit-locale="zh"]','无障碍城市地图');
  await fill('[data-edit-field="title"][data-edit-locale="en"]','Accessible City Map');
  await click(addProject);
  await ready('return document.querySelectorAll(".editor-records > .record-list > li").length===2');
  await fill('[data-edit-field="title"][data-edit-locale="zh"]','另一项目');
  await fill('[data-edit-field="title"][data-edit-locale="en"]','Other Project');
  const otherEntry=await exec('return [...document.querySelectorAll(".editor-records > .record-list > li")].find(e=>e.dataset.entryId!==arguments[0]).dataset.entryId','local-'+imageProjectId);
  const otherId=otherEntry.slice('local-'.length);
  assert.ok(uuid(otherId)&&otherId!==imageProjectId);
  await exec(`[...document.querySelector('.editor-records > .record-list > li[data-entry-id="'+arguments[0]+'"]').querySelectorAll('.record-actions button')].find(b=>b.textContent==='上移').click()`,otherEntry);
  await saveProjects();
  assert.deepEqual(fixture.textFixture.projectIds(siteId),[otherId,imageProjectId]);
  assert.equal(ownerAssets.references[slot],imageId);
  assert.equal(ownerAssets.references['project:'+otherId],undefined);
  assert.equal(ownerAssets.revision,fileRevision);

  await native.reload();
  await ready('return [...document.querySelectorAll(".editor-records > .record-list > li")].map(r=>r.dataset.entryId).join(",")===arguments[0]',otherEntry+',local-'+imageProjectId);
  await click('.dashboard-header .dashboard-preview-button');
  await ready('return document.querySelector("dialog[open] select")?.value==="local"');
  await exec(`const source=document.querySelector('dialog[open] select');source.value='saved';source.dispatchEvent(new Event('change',{bubbles:true}));`);
  try {
    await ready(`
      const [id,other]=arguments;
      const list=document.querySelector('dialog[open] [data-site-section="projects"]');
      const row=list?.querySelector('[data-preview-entry="'+id+'"]');
      const img=row?.querySelector('img.private-asset-image');
      return document.body.textContent.includes('已确认保存的私人草稿')&&
        list?.querySelector('article')?.dataset.previewEntry===other&&
        list.querySelector('[data-preview-entry="'+other+'"] img.private-asset-image')===null&&
        row?.querySelector('h3')?.textContent==='无障碍城市地图'&&img?.complete&&img.naturalWidth===96;
    `,'local-'+imageProjectId,otherEntry);
  } catch(error){
    const projectPreview=await exec(`
      const dialog=document.querySelector('dialog[open]');
      return {source:dialog?.querySelector('select')?.value,status:dialog?.querySelector('[role=status]')?.textContent,
        projects:[...document.querySelectorAll('dialog[open] [data-site-section="projects"] article')].map(article=>({
          id:article.dataset.previewEntry,title:article.querySelector('h3')?.textContent,
          image:article.querySelector('img.private-asset-image')?.naturalWidth,
        }))};
    `);
    throw Error('Unexpected saved project preview '+JSON.stringify(projectPreview),{cause:error});
  }
  await screenshot('saved-project-image-after-reorder');
  await native.navigate('/dashboard/files');
  await ready(loaded,portrait);
  assert.equal(await exec('return document.querySelectorAll("iframe,embed,object").length'),0);
  let safariLifecycle='NOT_RUN';
  if(kind==='safari'){
    const asset=ownerAssets.references.avatar;
    assert.ok(uuid(asset));
    const before=fixture.assetFixture.hits.length;
    const observed={};
    const budget=createS49Budget();
    await verifySafariAvatar({
      stage:{ownerHeaders:await browserFileAuth(origin,{native}),usersWorker:{origin},png:{asset},budget},
      safari:{native,attach,selectFile,ready,screenshot,click,exec},
      screenshotPrefix:'synthetic-lifecycle',
      saveEvidence:(name,value)=>{observed[name]=value;},
      readOnly(sql){
        assert.match(sql,/site_private[.]s49_file_revisions/);
        assert.match(sql,/storage[.]objects/);
        const references=[];
        for(const row of ownerAssets.history){
          const current=row.avatar??null;
          if(references.at(-1)!==current)references.push(current);
        }
        const versions=Object.fromEntries(references.filter(id=>id!==null).map(id=>{
          const file=ownerAssets.files.get(id);
          const object=fixture.assetFixture.objects.get(file.png.object_key);
          assert.equal(object.version,file.objectVersion);
          return [id,{version:object.version,sha256:file.sha256}];
        }));
        const receipts=ownerAssets.audit.filter(event=>event.type==='reference'&&event.slot==='avatar').map(event=>{
          const value=ownerAssets.operations.get(event.requestId).receipt;
          return {key:value.requestId,revision:value.revision,state:value.state};
        });
        return JSON.stringify({references,versions,receipts});
      },
    });
    assert.equal(observed.safariAvatar.preview.expectedWidth,48);
    assert.equal(observed.safariAvatar.refreshed,true);
    assert.equal(observed.safariAvatar.oldHttp,200);
    assert.equal(budget.snapshot().used.independentSqlObservations,1);
    assert.equal(ownerAssets.references.avatar,undefined);
    assert.equal(fixture.assetFixture.hits.slice(before).filter(hit=>hit.method==='POST').length,3);
    safariLifecycle='PASS';
    await native.navigate('/dashboard/files');
  }
  const writes=()=>fixture.assetFixture.hits.filter(hit=>hit.method==='POST').length;
  fixture.assetFixture.controls.lost=true;
  await attach('添加图片',fixturePng,'Recovered.png','image/png');
  await ready('return document.body.textContent.includes("结果待核对，请勿重新提交")');
  const before=writes();
  await native.navigate('/dashboard/files');
  await ready('return document.body.textContent.includes("结果待核对，请勿重新提交")');
  assert.equal(writes(),before);
  await exec('([...document.querySelectorAll("button")].find(e=>e.textContent==="核对原操作")).click()');
  await ready('return !document.body.textContent.includes("核对原操作")&&document.body.textContent.includes("Recovered.png")');
  assert.equal(writes(),before);
  await exec('document.querySelector(\'[aria-label="查看图片 Recovered.png"]\').click()');
  await ready(loaded,'Recovered.png');
  fixture.assetFixture.controls.lost=true;
  await attach('添加图片',fixturePng,'Alice only.png','image/png');
  await ready('return document.body.textContent.includes("结果待核对，请勿重新提交")');
  await exec(`void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(r=>r.ok&&location.assign('/login'))`);
  await ready('return location.pathname==="/login"');
  await login('b');
  await native.navigate('/dashboard/files');
  await ready('return document.body.textContent.includes("文件目录已核对")');
  assert.equal(await exec('return document.querySelectorAll(".private-assets-list li").length'),0);
  assert.equal(await exec('return document.body.textContent.includes("核对原操作")'),false);
  assert.equal(await exec('return Object.keys(sessionStorage).some(key=>key.startsWith("ecv-private-file-operation:"))'),false);
  const counts=fixture.assetFixture.hits.reduce((out,{method,path})=>{
    if(method==='POST')out.writes++;
    if(method==='GET'&&path.endsWith('/content'))out.reads++;
    return out;
  },{writes:0,reads:0});
  assert.equal(counts.writes,kind==='chrome'?15:13);
  assert.ok(counts.reads>=3);
  result={browser:native.info,mode:'synthetic',pdfReplacement:kind==='chrome'?'PASS':'NOT_RUN',avatar:'PASS',safariLifecycle,crossTabSavedReference:kind==='chrome'?'PASS':'NOT_RUN',twoIndependentPdfReferences:'PASS',preview:'PASS',savedTextWithoutFileGrant:'PASS',changedSavedAssetRevision:'PASS',stableProjectReference:'PASS',projectRenameReorderAndRefresh:'PASS',originalKeyAndAccountSwitch:'PASS',...counts};
} finally {
  try{await close();}finally{await fixture.mf.dispose();}
}

const closed=await new Promise(resolve=>{
  const connection=createConnection({host:'127.0.0.1',port});
  connection.once('error',error=>resolve(error.code==='ECONNREFUSED'));
  connection.once('connect',()=>{connection.destroy();resolve(false);});
});
assert.ok(closed,'Synthetic Worker kept listening after cleanup');
const final={...result,loopbackListenerClosed:closed};
if(evidence&&process.env.S49_BIND_REHEARSAL==='1'){
  writeFileSync(join(evidence,'receipt.json'),JSON.stringify({...final,binding:s49BindingManifest()},null,2)+'\n',{flag:'wx',mode:0o600});
}
console.log(JSON.stringify(final));
