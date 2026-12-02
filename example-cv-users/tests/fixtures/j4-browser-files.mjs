import assert from 'node:assert/strict';
import {observeJ4SafariDownload,verifySafariDownloadDirectory} from '../../scripts/j4/safari-download.mjs';
import {sha256} from '../../scripts/j1-a/inputs.mjs';

const list='.private-assets-list > li';
const filePage='/dashboard/files';
const image=(name)=>'img[alt="'+name+'"]';
const loaded=(browser,name,within='.media-workspace')=>browser.ready('const img=document.querySelector(arguments[0]);return Boolean(img?.complete&&img.naturalWidth>0);',within+' '+image(name));

export function installCookies(browser,actor){
  return browser.native.setCookies(actor.headers.cookie.split('; ').map(pair=>{
    const index=pair.indexOf('=');
    return {name:pair.slice(0,index),value:pair.slice(index+1),domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
  }));
}

export async function captureFileLayout(browser,label){
  await browser.native.viewport({width:1440,height:900});
  await browser.exec('return document.fonts.ready.then(()=>true);');
  await browser.exec('window.scrollTo(0,0);');
  await browser.screenshot(label);
  await browser.native.viewport({width:390,height:844});
  await browser.ready('return innerWidth===390&&document.querySelector(".media-directory");');
  const english='.ui-locale-switch button:nth-of-type(2)';
  await browser.native.pointerClick(english);
  await browser.ready('return document.querySelector(".media-page-heading h1")?.textContent==="File management";');
  const geometry=await browser.exec(`const list=document.querySelector('.media-directory .media-file-list');
    return {viewport:innerWidth,width:document.documentElement.scrollWidth,
      directoryWidth:list?.getBoundingClientRect().width, directoryScroll:list?.scrollWidth};`);
  assert.equal(geometry.width,geometry.viewport);
  assert.ok(geometry.directoryWidth&&geometry.directoryScroll<=Math.ceil(geometry.directoryWidth));
  await browser.screenshot(label+'-mobile-en');
  await browser.exec('document.querySelector(".media-directory").scrollIntoView({block:"start"});');
  await browser.screenshot(label+'-mobile-directory-en');
  await browser.native.viewport({width:1440,height:900});
  await browser.native.pointerClick('.ui-locale-switch button:nth-of-type(1)');
  await browser.ready('return document.querySelector(".media-page-heading h1")?.textContent==="文件管理";');
}

async function prepareSafariBlobCapture(browser,names,downloadToDisk){
  await browser.exec(`
    const create=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click,blobs=new Map();
    const names=new Set(arguments[0]);
    const downloadToDisk=arguments[1];
    window.j4Downloads=[];
    URL.createObjectURL=function(blob){
      const url=create(blob);
      if(blob.type==='application/octet-stream')blobs.set(url,blob);
      return url;
    };
    HTMLAnchorElement.prototype.click=function(){
      const blob=blobs.get(this.href);
      if(!blob||!names.has(this.download))return click.call(this);
      const name=this.download;
      void blob.arrayBuffer().then(async bytes=>{
        const checksum=await crypto.subtle.digest('SHA-256',bytes);
        window.j4Downloads.push({name,size:bytes.byteLength,sha256:[...new Uint8Array(checksum)].map(b=>b.toString(16).padStart(2,'0')).join('')});
      });
      if(downloadToDisk)return click.call(this);
    };`,names,downloadToDisk);
}

export async function verifyJ4BrowserFiles({browser,kind,entries,alice,bob,downloads,revoke,references,visual=false,safariDownloadDirectory}){
  await browser.native.viewport({width:1440,height:900});
  await installCookies(browser,alice);
  await browser.native.navigate(filePage);
  const count=entries.length;
  assert.equal(new Set(entries.map(entry=>entry.name)).size,count);
  const waitForCatalog=()=>browser.ready('return document.querySelectorAll(arguments[0]).length===arguments[1];',list,count);
  await waitForCatalog();
  const names=await browser.exec('return [...document.querySelectorAll(arguments[0]+" strong")].map(row=>row.textContent);',list);
  const rowFor=name=>list+':nth-child('+(names.indexOf(name)+1)+')';
  assert.deepEqual([...names].sort(),entries.map(row=>row.name).sort());
  const slots=['avatar','pdf-zh','pdf-en'];
  const current=slots.map(slot=>references?references[slot]??'':entries.find(row=>row.kind===slot)?.file.assetId??'');
  const catalogState=async()=>{
    const controls=await browser.exec(`
      const slots=[...document.querySelectorAll('.media-workspace [data-media-slot]')];
      const writes=slots.flatMap(slot=>[...slot.querySelectorAll('input[type=file],.media-library-trigger,button.media-button-subtle')]);
      return {slots:slots.map(slot=>[slot.dataset.mediaSlot,slot.querySelector('strong')?.textContent??null]),
        writes:writes.length,enabled:writes.filter(control=>!control.disabled).length,
        select:document.querySelectorAll('.media-workspace select').length,
        readOnly:document.querySelector('.media-heading [role=status],.media-page-heading [role=status]')?.textContent??''};
    `);
    assert.deepEqual(controls.slots.slice(0,3),slots.map((slot,index)=>[slot,
      entries.find(entry=>entry.file.assetId===current[index])?.name??null]));
    assert.ok(controls.writes>=6);
    assert.equal(controls.enabled,0);
    assert.equal(controls.select,0);
    assert.match(controls.readOnly,/只读|read-only/);
    if(references){
      const listed=await browser.exec(`return [...document.querySelectorAll(arguments[0])].map(row=>[row.querySelector('strong').textContent,
        !/^(未引用|Unused)$/.test(row.querySelector('.media-use').textContent)]);`,list);
      const assigned=new Set(Object.values(references));
      assert.deepEqual(new Map(listed),new Map(entries.map(entry=>[entry.name,assigned.has(entry.file.assetId)])));
    }
  };
  await catalogState();
  const portrait=entries.find(row=>row.file.assetId===current[0]);
  if(portrait)await loaded(browser,portrait.name);
  if(visual)await captureFileLayout(browser,'restored-directory');
  else await browser.screenshot('restored-directory');
  for(const entry of entries.filter(row=>!row.kind.startsWith('pdf')&&row!==portrait)){
    const view=rowFor(entry.name)+' button[aria-haspopup=dialog]';
    await browser.exec('document.querySelector(arguments[0]).scrollIntoView({block:"center"});',view);
    await browser.native.pointerClick(view);
    await loaded(browser,entry.name,'dialog.local-image-dialog[open]');
    await browser.screenshot('restored-directory-images');
    await browser.native.escape();
    await browser.ready('return !document.querySelector("dialog[open]");');
  }
  const pdfs=entries.filter(row=>row.kind.startsWith('pdf'));
  if(kind==='safari'){
    if(safariDownloadDirectory)verifySafariDownloadDirectory(safariDownloadDirectory);
    await prepareSafariBlobCapture(browser,pdfs.map(row=>row.name),Boolean(safariDownloadDirectory));
  }
  for(const entry of pdfs){
    const button=rowFor(entry.name)+' .media-directory-actions > span > button';
    if(kind==='chrome'){
      const saved=await browser.native.privateDownloadFrom(button,entry.file.assetId);
      assert.equal(saved.status,200);
      assert.equal(saved.headers['cache-control'],'private, no-store');
      assert.equal(saved.name,entry.name);
      assert.deepEqual(saved.bytes,Buffer.from(entry.bytes));
      downloads.push({name:saved.name,size:saved.bytes.length,sha256:sha256(saved.bytes),method:'browser-download'});
    }else{
      if(safariDownloadDirectory)verifySafariDownloadDirectory(safariDownloadDirectory);
      await browser.native.pointerClick(button);
      const waitForDownload=()=>browser.ready('return window.j4Downloads.some(row=>row.name===arguments[0]);',entry.name);
      try{await waitForDownload();}
      catch(error){
        if(!safariDownloadDirectory||!error.message.includes('"error":"unexpected alert open"'))throw error;
        await browser.native.acceptLocalDownloadPrompt();
        await waitForDownload();
      }
      const proof=await browser.exec('return window.j4Downloads.find(row=>row.name===arguments[0]);',entry.name);
      assert.deepEqual(proof,{name:entry.name,size:entry.bytes.length,sha256:entry.file.sha256});
      downloads.push({...proof,method:'native-Safari-Blob'});
      if(safariDownloadDirectory)downloads.push(await observeJ4SafariDownload(safariDownloadDirectory,{
        name:entry.name,size:entry.bytes.length,expected:entry.file.sha256}));
    }
  }
  if(visual&&pdfs.length){
    const view=rowFor(pdfs[0].name)+' button[aria-haspopup=dialog]';
    await browser.exec('document.querySelector(arguments[0]).scrollIntoView({block:"center"});',view);
    await browser.native.pointerClick(view);
    await browser.ready('const page=document.querySelector("dialog.local-pdf-dialog[open] canvas:not([hidden])");return page?.width>0&&page.height>0;');
    await browser.screenshot('restored-directory-pdf');
    await browser.native.escape();
    await browser.ready('return !document.querySelector("dialog[open]");');
  }
  await browser.native.reload();
  await waitForCatalog();
  await catalogState();
  if(portrait)await loaded(browser,portrait.name);
  await browser.screenshot('restored-directory-refreshed');

  await installCookies(browser,bob);
  await browser.native.navigate(filePage);
  await browser.ready('return /文件目录已核对|File catalog loaded/.test(document.querySelector(".private-assets-notice")?.textContent??"");');
  assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',list),0);
  assert.equal(await browser.exec('return Boolean(document.querySelector(".private-assets-workspace img.private-asset-image"));'),false);

  await browser.screenshot('restored-directory-other-owner');

  if(revoke){
    await revoke();
    await installCookies(browser,alice);
    await browser.native.navigate(filePage);
    await browser.ready('return /当前会话或资格不能访问文件|Current session is not authorized/.test(document.querySelector(".private-assets-notice")?.textContent??"");');
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',list),0);
    await browser.screenshot('restored-directory-revoked');
  }
  return {browser:browser.native.info,downloads,passed:true};
}
