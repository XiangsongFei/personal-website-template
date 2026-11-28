import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createConnection,createServer} from 'node:net';
import {join} from 'node:path';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {fixturePdf,fixturePng,privateAssetsFixture} from '../fixtures/private-assets.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {s49BindingManifest} from '../../scripts/s49/binding-manifest.mjs';
import {replacePdfFromBrowser} from '../../scripts/s49/browser-files.mjs';
import {browserFileAuth} from '../../scripts/s49/first-png.mjs';
import {openS49Browser} from '../../scripts/s49/browser.mjs';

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
  const {native,exec,ready,click,fill,screenshot,login:signIn,attach,selectFile,close:closeBrowser}
    =await openS49Browser({kind,origin,evidence});
  close=closeBrowser;
  const login=name=>signIn({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD});
  const portrait='林见山 · 头像.png';
  await login('a');
  await native.navigate('/dashboard/files');
  await attach('上传 头像',fixturePng,portrait,'image/png');
  await selectFile(portrait);
  const loaded='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96&&i.src.startsWith("blob:"))';
  await ready(loaded,portrait);
  const pdf=await fixturePdf();
  await attach('上传 中文简历 PDF',pdf,'中文简历.pdf','application/pdf');
  await selectFile('中文简历.pdf');
  await attach('上传 英文简历 PDF',pdf,'Resume.pdf','application/pdf');
  await selectFile('Resume.pdf');
  await ready('return [...document.querySelectorAll(".private-assets-list li")].filter(e=>e.textContent.includes("已被当前草稿引用")).length===3');
  await screenshot('files');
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
      [...document.querySelectorAll('.private-assets-slot button')].find(e=>e.textContent==='私有下载').click();`);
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
  fixture.assetFixture.controls.changedCatalogRead=2;
  await click('.site-preview-retry');
  await ready('return document.body.textContent.includes("读取期间草稿版本发生变化，请重新读取")');
  assert.equal(await exec('return document.querySelectorAll("dialog[open] img.private-asset-image").length'),0);
  await native.navigate('/dashboard/editor#projects');
  const addProject='.editor-records > button.record-add';
  await ready('const button=document.querySelector(arguments[0]);return button?.textContent.includes("添加项目")&&!button.matches(":disabled")',addProject);
  await click(addProject);
  await ready('return !!document.querySelector(arguments[0])','[data-edit-field="title"][data-edit-locale="zh"]');
  await fill('[data-edit-field="title"][data-edit-locale="zh"]','可访问性地图');
  await fill('[data-edit-field="title"][data-edit-locale="en"]','Accessibility Map');
  await ready('return [...document.querySelectorAll(".dashboard button")].some(e=>e.textContent.trim()==="保存草稿"&&!e.disabled)');
  await exec('([...document.querySelectorAll(".dashboard button")].find(e=>e.textContent.trim()==="保存草稿")).click()');
  await ready('return [...document.querySelectorAll("input[type=file]")].some(e=>e.getAttribute("aria-label")==="上传 私有图片"&&!e.disabled)');
  await attach('上传 私有图片',fixturePng,'Accessible Map.png','image/png');
  await selectFile('Accessible Map.png');
  await ready(loaded,'Accessible Map.png');
  await native.navigate('/dashboard/files');
  await ready(loaded,portrait);
  assert.equal(await exec('return document.querySelectorAll("iframe,embed,object").length'),0);
  const writes=()=>fixture.assetFixture.hits.filter(hit=>hit.method==='POST').length;
  fixture.assetFixture.controls.lost=true;
  await attach('上传 私有图片',fixturePng,'Recovered.png','image/png');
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
  await attach('上传 私有图片',fixturePng,'Alice only.png','image/png');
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
  assert.equal(counts.writes,kind==='chrome'?13:10);
  assert.ok(counts.reads>=3);
  result={browser:native.info,mode:'synthetic',pdfReplacement:kind==='chrome'?'PASS':'NOT_RUN',avatar:'PASS',twoIndependentPdfReferences:'PASS',preview:'PASS',changedSavedAssetRevision:'PASS',stableProjectReference:'PASS',originalKeyAndAccountSwitch:'PASS',...counts};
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
