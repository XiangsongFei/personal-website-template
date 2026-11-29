import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from '../fixtures/private-assets.mjs';
import {runtime} from '../runtime.mjs';

const evidence=process.env.S49_EVIDENCE;
if(evidence)mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'ecv-s49-experience-'));
const production='https://admin.example-cv.com', project='makwjnbubmrmopjhzror';
const testAuth=await realAuthority({url:'https://'+project+'.supabase.co'});
const network=[];
let worker,browser;
try{
  worker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime(){
      const mf=runtime({bindings:{USERS_MODE:'production',USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PROJECT_REF:project,
        USERS_SUPABASE_URL:'https://'+project+'.supabase.co',USERS_APP_ORIGIN:production,USERS_PUBLISHABLE_KEY:TEST_KEY},
      outboundService:request=>testAuth.fetch(request)});
      return {ready:mf.ready,dispose:()=>mf.dispose(),async dispatchFetch(target,init){
        const url=new URL(target);
        const headers=new Headers(init.headers);
        if(headers.get('origin')===url.origin)headers.set('origin',production);
        network.push({path:url.pathname,method:init.method,body:!!init.body});
        return mf.dispatchFetch(production+url.pathname+url.search,{...init,headers});
      }};
    },
  });
  browser=await openS49Browser({kind:process.argv[2],origin:worker.origin,evidence});
  const {native,exec,ready,click,fill,screenshot,login,attach}=browser;
  async function loginAs(name){
    const email='user-'+name+'@example.invalid';
    if(process.argv[2]==='chrome')return login({email,password:TEST_PASSWORD});
    await exec(`
      void fetch('/api/account/login',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({email:arguments[0],password:arguments[1]})}).then(async response=>{
          const result=await response.json();
          if(response.ok&&result.ok&&result.next==='/account')location.assign('/dashboard');
          else document.documentElement.dataset.fixtureLogin=String(response.status);
        });`,email,TEST_PASSWORD);
    await ready('return location.pathname==="/dashboard"||!!document.documentElement.dataset.fixtureLogin');
    assert.equal(await exec('return document.documentElement.dataset.fixtureLogin??null'),null);
  }
  const button=async label=>{await ready('return [...document.querySelectorAll("button")].some(x=>x.textContent.trim()===arguments[0]&&!x.disabled)',label);
    await exec('[...document.querySelectorAll("button")].find(x=>x.textContent.trim()===arguments[0]).click()',label);};
  const start=()=>button('进入本地文件体验');
  const visible='return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===arguments[1]&&i.src.startsWith("blob:"))';
  const count='return document.querySelectorAll(".private-assets-list li").length===arguments[0]';
  const nav=href=>click('.dashboard-nav-item[href="'+href+'"]');

  await native.navigate('/dashboard/files');
  await ready('return location.pathname==="/login"&&!document.querySelector(".private-assets-workspace")');
  await loginAs('a');
  await nav('/dashboard/files');
  await ready('return !!document.querySelector(".private-assets-workspace")&&!document.querySelector("input[type=file]")');
  await start();
  await attach('选择 头像',Buffer.from('bad png'),'invalid.png','image/png');
  await ready('return document.body.textContent.includes("文件格式无效")');
  await attach('选择 头像',Buffer.alloc(65_537),'oversize.png','image/png');
  await ready(count,0);
  await attach('选择 头像',fixturePng,'原头像.png','image/png');
  await ready(visible,'原头像.png',96);
  await exec(`const original=File.prototype.arrayBuffer;
    let finish;
    const barrier=new Promise(resolve=>{finish=resolve;});
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,value:async function(){
      if(this.name==='体验头像.png')await barrier;
      return original.call(this);
    }});
    window.s49FinishFileCheck=()=>{finish();delete File.prototype.arrayBuffer;};`);
  await attach('选择 头像',fixtureReplacementPng,'体验头像.png','image/png');
  await ready(`const slot=document.querySelector('[aria-label=头像]');
    return slot.querySelector('select').disabled&&[...slot.querySelectorAll('button')]
      .some(button=>button.disabled&&button.textContent==='移除引用');`);
  await exec('window.s49FinishFileCheck()');
  await ready(visible,'体验头像.png',48);
  const portraitId=await exec('return document.querySelector("[aria-label=头像] select").value');
  await button('移除引用');
  await ready('return !document.querySelector("[aria-label=头像] img")');
  await exec(`const select=document.querySelector('[aria-label=头像] select');
    select.value=arguments[0];select.dispatchEvent(new Event('change',{bubbles:true}));`,portraitId);
  await ready(visible,'体验头像.png',48);

  const pdf=await fixturePdf(false,'Chinese local PDF');
  const english=await fixturePdf(false,'English local PDF');
  await attach('选择 中文简历 PDF',pdf,'本地简历.pdf','application/pdf');
  await ready(count,3);
  await attach('选择 英文简历 PDF',english,'Resume.pdf','application/pdf');
  await ready(count,4);
  await attach('选择 中文简历 PDF',pdf,'本地简历更新.pdf','application/pdf');
  await ready(count,5);
  await ready('return [...document.querySelectorAll(".private-assets-slot")].some(e=>e.querySelector("select")?.selectedOptions[0]?.textContent==="本地简历更新.pdf")');
  await attach('选择 英文简历 PDF',english,'Resume revised.pdf','application/pdf');
  await ready(count,6);
  await ready(`const [zh,en]=[...document.querySelectorAll('.private-assets-slot select')].slice(1,3);
    return zh?.selectedOptions[0]?.textContent==='本地简历更新.pdf'&&en?.selectedOptions[0]?.textContent==='Resume revised.pdf';`);
  await screenshot('local-file-center-pdfs');
  if(process.argv[2]==='chrome'){
    for(const [slot,name,data] of [['中文简历 PDF','本地简历更新.pdf',pdf],['英文简历 PDF','Resume revised.pdf',english]]){
      const download=await native.privateDownload(slot,undefined,'下载本地文件');
      assert.equal(download.name,name);
      assert.deepEqual(download.bytes,Buffer.from(data));
    }
  }else{
    await exec(`
      const original=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){
        if(!this.href.startsWith('blob:'))return original.call(this);
        HTMLAnchorElement.prototype.click=original;
        const name=this.download;
        fetch(this.href).then(r=>r.arrayBuffer()).then(bytes=>{
          window.s49LocalDownload=[name,btoa(String.fromCharCode(...new Uint8Array(bytes)))];
        });
      };`);
    await button('下载本地文件');
    await ready('return window.s49LocalDownload?.[0]==="本地简历更新.pdf"');
    assert.deepEqual(Buffer.from(await exec('return window.s49LocalDownload[1]'),'base64'),Buffer.from(pdf));
  }

  await nav('/dashboard/editor#profile');
  await ready('return location.pathname==="/dashboard/editor"&&!!document.querySelector(".editor-preview img.private-asset-image")');
  await screenshot('local-portrait-editor');
  await click('.dashboard-header .dashboard-preview-button');
  await ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===48)');
  await screenshot('local-portrait-full-preview');
  await click('dialog[open] .site-preview-close');
  await ready(`return !document.querySelector('dialog[open]')&&
    !!history.state?.exampleCvEditorMount&&!document.documentElement.hasAttribute('data-workspace-verifying');`);
  await click('.dashboard-nav-item[href="#projects"]');
  const add='.editor-records > button.record-add';
  await ready('return !!document.querySelector(arguments[0])&&!document.querySelector(arguments[0]).disabled',add);
  await click(add);
  await ready('return !!document.querySelector("[data-edit-field=title][data-edit-locale=zh]")');
  const project1=await exec('return document.querySelector(".editor-records .record-list > li").dataset.entryId');
  await fill('[data-edit-field=title][data-edit-locale=zh]','本地地图项目');
  await attach('选择 私有图片',fixturePng,'地图预览.png','image/png');
  await ready(visible,'地图预览.png',96);
  await attach('选择 私有图片',fixtureReplacementPng,'替换后地图.png','image/png');
  await ready(visible,'替换后地图.png',48);
  const projectSelector='[data-entry-id="'+project1+'"] .private-assets-slot';
  const projectImageId=await exec('return document.querySelector(arguments[0]+" select").value',projectSelector);
  await exec(`[...document.querySelectorAll(arguments[0]+' button')].find(x=>x.textContent==='移除引用').click()`,projectSelector);
  await ready('return !document.querySelector(arguments[0]+" img")',projectSelector);
  await exec(`const select=document.querySelector(arguments[0]+' select');select.value=arguments[1];
    select.dispatchEvent(new Event('change',{bubbles:true}));`,projectSelector,projectImageId);
  await click(add);
  await ready('return document.querySelectorAll(".editor-records .record-list > li").length===2');
  const other=await exec('return [...document.querySelectorAll(".editor-records .record-list > li")].find(e=>e.dataset.entryId!==arguments[0]).dataset.entryId',project1);
  await fill('[data-entry-id="'+other+'"] [data-edit-field=title][data-edit-locale=zh]','另一个项目');
  await exec(`[...document.querySelector('[data-entry-id="'+arguments[0]+'"]').querySelectorAll('.record-actions button')].find(e=>e.textContent==='上移').click()`,other);
  await click('.dashboard-header .dashboard-preview-button');
  await ready(`
    const [other,first]=arguments, projects=document.querySelector('dialog[open] [data-site-section=projects]');
    const row=projects?.querySelector('[data-preview-entry="'+first+'"]');
    return projects?.querySelector('article')?.dataset.previewEntry===other&&row?.querySelector('img')?.naturalWidth===48;
  `,other,project1);
  await screenshot('local-projects-full-preview');

  await click('dialog[open] .site-preview-close');
  await ready('return !document.querySelector("dialog[open]")');
  await click('[data-entry-id="'+project1+'"] .record-actions button.record-delete');
  await button('确认删除');
  await ready('return !document.querySelector(arguments[0])',projectSelector);
  await nav('/dashboard/files');
  await ready(count,8);
  await ready(`return [...document.querySelectorAll('.private-assets-list li')]
    .some(row=>row.textContent.includes('替换后地图.png')&&row.textContent.includes('未被当前草稿引用'));`);
  await nav('/account');
  await ready(`return location.pathname==='/account'&&!!document.querySelector('.dashboard-nav-item[href="/dashboard/files"]');`);
  await nav('/dashboard/files');
  await ready(count,8);
  const blobUrl=await exec('return document.querySelector("[aria-label=头像] img").src');
  await button('清除体验文件');
  await ready(count,0);
  await exec('void fetch(arguments[0]).then(()=>window.s49Revoked=false,()=>window.s49Revoked=true)',blobUrl);
  await ready('return window.s49Revoked===true');
  await button('退出体验');
  await start();
  await ready(count,0);
  await attach('选择 头像',fixturePng,'刷新后应清除.png','image/png');
  await ready(count,1);
  await native.reload();
  await ready('return !!document.querySelector(".private-assets-workspace")&&!document.querySelector("input[type=file]")');
  await start();
  await ready(count,0);
  await attach('选择 头像',fixturePng,'换号后应清除.png','image/png');
  await ready(count,1);
  await exec(`window.s49BeforeSessionChange=true;
    const channel=new BroadcastChannel('ecv-workspace-session');
    channel.postMessage({type:'changed',source:'browser-session-test'});channel.close();`);
  await ready('return !window.s49BeforeSessionChange&&!!document.querySelector(".private-assets-workspace")&&!document.querySelector("input[type=file]")');
  assert.equal(await exec('return Object.keys(sessionStorage).some(k=>k.startsWith("ecv-private-file-operation:"))'),false);

  await start();
  await attach('选择 头像',fixturePng,'登出后应清除.png','image/png');
  await ready(count,1);
  if(process.argv[2]==='chrome'){
    const tab=await native.openTab('/account');
    try{
      await tab.click('button:has-text("退出登录")');
      await tab.waitFor('.account-form');
      await ready('return location.pathname==="/login"&&!document.querySelector(".private-assets-workspace")');
    }finally{await tab.close();}
  }else{
    await exec(`void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})
      .then(r=>{if(r.ok)location.assign('/login');});`);
  }
  await ready('return location.pathname==="/login"');
  await loginAs('b');
  await nav('/dashboard/files');
  await ready('return !!document.querySelector(".private-assets-workspace")&&!document.querySelector("input[type=file]")');
  await start();
  await ready(count,0);
  const forbidden=network.filter(r=>/^\/(?:api\/(?:files|assets|sites)|storage\/v1)(?:\/|$)/.test(r.path));
  assert.deepEqual(forbidden,[]);
  const bodies=network.filter(r=>r.body);
  assert.ok(bodies.every(r=>/^\/api\/account\/(?:login|logout)$/.test(r.path)));
  const result={browser:native.info,mode:'production-shaped local fixture',fileRequests:forbidden.length,
    nonAccountRequestBodies:bodies.filter(r=>!r.path.startsWith('/api/account/')).length,accountSwitch:true,refresh:true,passed:true};
  if(evidence)writeFileSync(join(evidence,process.argv[2]+'-experience.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(result));
}catch(error){
  if(evidence)writeFileSync(join(evidence,process.argv[2]+'-failure.json'),JSON.stringify({
    message:error.message,requests:network.map(({path,method})=>({path,method})),
    location:await browser?.exec(`return {path:location.pathname,hash:location.hash,
      heading:document.querySelector('.editor-heading h1')?.textContent,
      verifying:document.documentElement.hasAttribute('data-workspace-verifying')};`).catch(()=>undefined),
  },null,2)+'\n',{mode:0o600});
  throw error;
}finally{
  try{await browser?.close();}finally{
    try{if(worker)assert.equal(await worker.close(),true);}finally{rmSync(root,{recursive:true,force:true});}
  }
}
