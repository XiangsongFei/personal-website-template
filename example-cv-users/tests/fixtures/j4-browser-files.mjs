import assert from 'node:assert/strict';
import {sha256} from '../../scripts/j1-a/inputs.mjs';

const list='.private-assets-list > li';
const filePage='/dashboard/files';
const image=(name)=>'.private-assets-workspace img[alt="'+name+'"]';
const loaded=(browser,name)=>browser.ready('const img=document.querySelector(arguments[0]);return Boolean(img?.complete&&img.naturalWidth>0);',image(name));

export function installCookies(browser,actor){
  return browser.native.setCookies(actor.headers.cookie.split('; ').map(pair=>{
    const index=pair.indexOf('=');
    return {name:pair.slice(0,index),value:pair.slice(index+1),domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
  }));
}

async function prepareSafariBlobCapture(browser,names){
  await browser.exec(`
    const create=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click,blobs=new Map();
    const names=new Set(arguments[0]);
    window.j4Downloads=[];
    URL.createObjectURL=function(blob){
      const url=create(blob);
      if(blob.type==='application/octet-stream')blobs.set(url,blob);
      return url;
    };
    HTMLAnchorElement.prototype.click=function(){
      const blob=blobs.get(this.href);
      // Keep this synthetic rehearsal out of the system Downloads folder.
      // The actual UI has already fetched, checked and prepared the download.
      if(!blob||!names.has(this.download))return click.call(this);
      const name=this.download;
      void blob.arrayBuffer().then(async bytes=>{
        const checksum=await crypto.subtle.digest('SHA-256',bytes);
        window.j4Downloads.push({name,size:bytes.byteLength,sha256:[...new Uint8Array(checksum)].map(b=>b.toString(16).padStart(2,'0')).join('')});
      });
    };`,names);
}

export async function verifyJ4BrowserFiles({browser,kind,entries,alice,bob,downloads,revoke,references}){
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
      const grid=document.querySelector('.private-assets-grid');
      const uploads=[...grid.querySelectorAll('input[type=file]')];
      const selectors=[...grid.querySelectorAll('select')];
      const removals=[...grid.querySelectorAll('button')].filter(el=>/移除引用|Remove reference/.test(el.textContent));
      return {disabled:[uploads,selectors,removals].map(items=>({total:items.length,disabled:items.filter(el=>el.disabled).length})),
        selections:selectors.map(el=>el.value)};
    `);
    const referenced=current.filter(Boolean).length;
    assert.deepEqual(controls,{disabled:[{total:4,disabled:4},{total:3,disabled:3},{total:referenced,disabled:referenced}],selections:current});
    if(references){
      const listed=await browser.exec(`return [...document.querySelectorAll(arguments[0])].map(row=>[row.querySelector('strong').textContent,
        [...row.querySelectorAll('span')].some(span=>/^(已被当前草稿引用|Referenced by current draft)$/.test(span.textContent))]);`,list);
      const assigned=new Set(Object.values(references));
      assert.deepEqual(new Map(listed),new Map(entries.map(entry=>[entry.name,assigned.has(entry.file.assetId)])));
    }
  };
  await catalogState();
  const portrait=entries.find(row=>row.file.assetId===current[0]);
  if(portrait)await loaded(browser,portrait.name);
  for(const entry of entries.filter(row=>!row.kind.startsWith('pdf')&&row!==portrait)){
    await browser.native.pointerClick(rowFor(entry.name)+' button');
    await loaded(browser,entry.name);
  }
  await browser.screenshot('restored-directory-images');
  const pdfs=entries.filter(row=>row.kind.startsWith('pdf'));
  if(kind==='safari')await prepareSafariBlobCapture(browser,pdfs.map(row=>row.name));
  for(const entry of pdfs){
    const button=rowFor(entry.name)+' .media-directory-actions button';
    if(kind==='chrome'){
      const saved=await browser.native.privateDownloadFrom(button,entry.file.assetId);
      assert.equal(saved.status,200);
      assert.equal(saved.headers['cache-control'],'private, no-store');
      assert.equal(saved.name,entry.name);
      assert.deepEqual(saved.bytes,Buffer.from(entry.bytes));
      downloads.push({name:saved.name,size:saved.bytes.length,sha256:sha256(saved.bytes),method:'browser-download'});
    }else{
      await browser.native.pointerClick(button);
      await browser.ready('return window.j4Downloads.some(row=>row.name===arguments[0]);',entry.name);
      const proof=await browser.exec('return window.j4Downloads.find(row=>row.name===arguments[0]);',entry.name);
      assert.deepEqual(proof,{name:entry.name,size:entry.bytes.length,sha256:entry.file.sha256});
      downloads.push({...proof,method:'native-Safari-Blob'});
    }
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
