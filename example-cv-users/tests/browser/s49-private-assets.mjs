import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createConnection,createServer} from 'node:net';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {introductionRuntime} from '../fixtures/introduction-rpc.mjs';
import {fixturePdf,fixturePng,privateAssetsFixture} from '../fixtures/private-assets.mjs';
import {TEST_PASSWORD} from '../auth-fixture.mjs';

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
  let native;
  if(kind==='chrome'){
    const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
    const browser=await chromium.launch({channel:'chrome'});
    close=()=>browser.close();
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:940}});
    native={
      navigate:target=>page.goto(origin+target), execute:(script,args)=>page.evaluate("(function(){"+script+"})(..."+JSON.stringify(args)+")"),
      shot:path=>page.screenshot({path,animations:'disabled'}),
      info:browser.version(),
    };
  }else{
    const driver=process.env.S47_SAFARI_DRIVER;
    assert.match(driver,/^http:\/\/127\.0\.0\.1:\d+$/);
    async function wire(path,method,body){
      const action=path.split('/').at(-1);
      const response=await fetch(driver+'/session'+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
        ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})})
        .catch(error=>{throw Error('NATIVE_SAFARI_TRANSPORT '+method+' '+action,{cause:error});});
      assert.ok(response.ok,'NATIVE_SAFARI_HTTP_'+response.status+' '+(response.ok?'':await response.text()));
      return (await response.json()).value;
    }
    const {sessionId,capabilities}=await wire('','POST',{capabilities:{alwaysMatch:{browserName:'safari',acceptInsecureCerts:true}}});
    const session='/'+sessionId;
    close=()=>wire(session,'DELETE');
    await wire(session+'/window/rect','POST',{width:1440,height:940,x:0,y:0});
    native={
      navigate:path=>wire(session+'/url','POST',{url:origin+path}),
      execute:(script,args)=>wire(session+'/execute/sync','POST',{script,args}),
      shot:async path=>{
        const root=await wire(session+'/element','POST',{using:'css selector',value:'body'});
        const key=root['element-6066-11e4-a52e-4f735466cecf'];
        const capture=await wire(session+'/element/'+key+'/screenshot','GET');
        writeFileSync(path,Buffer.from(capture,'base64'),{mode:0o600});
      },
      info:capabilities.browserName+' '+capabilities.browserVersion,
    };
  }
  const exec=(script,...args)=>native.execute(script,args);
  const ready=async(script,...args)=>{
    for(let i=0;i<100;i++){
      try{
        if(await exec(script,...args))return;
      }catch(error){
        if(!/Execution context was destroyed|document was unloaded/i.test(error.message))throw error;
      }
      await wait(100);
    }
    throw Error('BROWSER_EXPECTATION_FAILED '+script);
  };
  const click=selector=>exec('document.querySelector(arguments[0]).click()',selector);
  const fill=(selector,value)=>exec(`
    const input=document.querySelector(arguments[0]);
    if(!input)throw Error('BROWSER_FIELD_MISSING '+arguments[0]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,arguments[1]);
    input.dispatchEvent(new Event('input',{bubbles:true}));`,selector,value);
  const screenshot=name=>evidence?native.shot(join(evidence,kind+'-'+name+'.png')):undefined;
  async function login(name){
    await native.navigate('/login');
    await ready('return !!document.querySelector(".account-form button[type=submit]")');
    await exec(`
      for (const [name,value] of [['email',arguments[0]],['password',arguments[1]]]) {
        const input=document.querySelector('[name='+name+']');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      }`,'user-'+name+'@example.invalid',TEST_PASSWORD);
    await click('.account-form button[type=submit]');
    await ready('return location.pathname==="/dashboard"');
  }
  async function attach(label,bytes,name,mime){
    await ready('return [...document.querySelectorAll("input[type=file]")].some(e=>e.getAttribute("aria-label")===arguments[0]&&!e.disabled)',label);
    await exec(`
      const [label,encoded,name,mime]=arguments;
      const field=[...document.querySelectorAll('input[type=file]')].find(e=>e.getAttribute('aria-label')===label);
      const data=new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],name,{type:mime}));
      field.files=data.files;
      field.dispatchEvent(new Event('change',{bubbles:true}));`,label,Buffer.from(bytes).toString('base64'),name,mime);
  }
  async function selectFile(name){
    await ready('return [...document.querySelectorAll(".private-assets-slot select")].some(e=>!e.disabled&&[...e.options].some(o=>o.text===arguments[0]))',name);
    await exec(`
      const name=arguments[0], select=[...document.querySelectorAll('.private-assets-slot select')].find(e=>[...e.options].some(o=>o.text===name));
      select.value=[...select.options].find(o=>o.text===name).value;
      select.dispatchEvent(new Event('change',{bubbles:true}));`,name);
  }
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
  assert.equal(counts.writes,10);
  assert.ok(counts.reads>=3);
  result={browser:native.info,mode:'synthetic',avatar:'PASS',twoIndependentPdfReferences:'PASS',preview:'PASS',changedSavedAssetRevision:'PASS',stableProjectReference:'PASS',originalKeyAndAccountSwitch:'PASS',...counts};
} finally {
  try{await close();}finally{await fixture.mf.dispose();}
}

const closed=await new Promise(resolve=>{
  const connection=createConnection({host:'127.0.0.1',port});
  connection.once('error',error=>resolve(error.code==='ECONNREFUSED'));
  connection.once('connect',()=>{connection.destroy();resolve(false);});
});
assert.ok(closed,'Synthetic Worker kept listening after cleanup');
console.log(JSON.stringify({...result,loopbackListenerClosed:closed}));
