import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {withJ3Browser} from '../../scripts/j3/browser-flow.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from '../fixtures/private-assets.mjs';
import {j4RestoredHttpFixture} from '../fixtures/j4-restore-http.mjs';

const [kind,artifact,out,playwright]=process.argv.slice(2);
assert.ok(['chrome','safari'].includes(kind)&&artifact&&out&&playwright);
const evidence=resolve(out);
mkdirSync(evidence,{mode:0o700,recursive:true});
const profiles=[
  {kind:'avatar',name:'Recovered Portrait.png',bytes:fixturePng},
  {kind:'image',name:'Recovered Project.png',bytes:fixtureReplacementPng},
  {kind:'pdf-zh',name:'Recovered Chinese.pdf',bytes:await fixturePdf(false,'恢复目录合成中文简历')},
  {kind:'pdf-en',name:'Recovered English.pdf',bytes:await fixturePdf(false,'Recovered directory synthetic English CV')},
];
let fixture,result,closed=false;
const downloads=[];
const list='.private-assets-list > li';
const filePage='/dashboard/files';
const image=(name)=>'.private-assets-workspace img[alt="'+name+'"]';
const loaded=(browser,name)=>browser.ready('const img=document.querySelector(arguments[0]);return Boolean(img?.complete&&img.naturalWidth>0);',image(name));

function installCookies(browser,actor){
  return browser.native.setCookies(actor.headers.cookie.split('; ').map(pair=>{
    const index=pair.indexOf('=');
    return {name:pair.slice(0,index),value:pair.slice(index+1),domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'};
  }));
}

async function prepareSafariBlobCapture(browser){
  await browser.exec(`
    const create=URL.createObjectURL.bind(URL),click=HTMLAnchorElement.prototype.click,blobs=new Map();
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
      if(!blob||!/^Recovered (Chinese|English)[.]pdf$/.test(this.download))return click.call(this);
      const name=this.download;
      void blob.arrayBuffer().then(async bytes=>{
        const checksum=await crypto.subtle.digest('SHA-256',bytes);
        window.j4Downloads.push({name,size:bytes.byteLength,sha256:[...new Uint8Array(checksum)].map(b=>b.toString(16).padStart(2,'0')).join('')});
      });
    };`);
}

try{
  fixture=await j4RestoredHttpFixture({profiles,artifact,exposeBrowser:true});
  result=await withJ3Browser({kind,origin:fixture.origin,evidence,root:fixture.root,port:19444,
    tools:{playwright:{path:playwright},safari:{path:'/usr/bin/safaridriver'}}},async browser=>{
    await installCookies(browser,fixture.alice);
    await browser.native.navigate(filePage);
    await browser.ready('return document.querySelectorAll(arguments[0]).length===4;',list);
    const titles=await browser.exec('return [...document.querySelectorAll(arguments[0]+" strong")].map(row=>row.textContent).sort();',list);
    assert.deepEqual(titles,profiles.map(row=>row.name).sort());
    const disabledControls=await browser.exec(`
      const grid=document.querySelector('.private-assets-grid');
      const uploads=[...grid.querySelectorAll('input[type=file]')];
      const selectors=[...grid.querySelectorAll('select')];
      const removals=[...grid.querySelectorAll('button')].filter(el=>/移除引用|Remove reference/.test(el.textContent));
      return [uploads,selectors,removals].map(items=>({total:items.length,disabled:items.filter(el=>el.disabled).length}));
    `);
    assert.deepEqual(disabledControls,[{total:4,disabled:4},{total:3,disabled:3},{total:3,disabled:3}]);
    await loaded(browser,profiles[0].name);
    const project=profiles[1].name;
    await browser.native.pointerClick('button[aria-label$="'+project+'"]');
    await loaded(browser,project);
    await browser.screenshot('restored-directory-images');

    if(kind==='safari')await prepareSafariBlobCapture(browser);
    for(const [index,entry] of fixture.entries.filter(row=>row.kind.startsWith('pdf')).entries()){
      const section='.private-assets-grid section.private-assets-slot:nth-child('+(index+2)+')';
      const button=section+' button:first-child';
      const [heading,label]=await browser.exec('return [document.querySelector(arguments[0]+" h3").textContent,document.querySelector(arguments[1]).textContent];',section,button);
      if(kind==='chrome'){
        const saved=await browser.native.privateDownload(heading,entry.file.assetId,label);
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
    await browser.ready('return document.querySelectorAll(arguments[0]).length===4;',list);
    await loaded(browser,profiles[0].name);

    await installCookies(browser,fixture.bob);
    await browser.native.navigate(filePage);
    await browser.ready('return /文件目录已核对|File catalog loaded/.test(document.querySelector(".private-assets-notice")?.textContent??"");');
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',list),0);
    assert.equal(await browser.exec('return Boolean(document.querySelector(".private-assets-workspace img.private-asset-image"));'),false);

    fixture.setVariant('revoked');
    await installCookies(browser,fixture.alice);
    await browser.native.navigate(filePage);
    await browser.ready('return /当前会话或资格不能访问文件|Current session is not authorized/.test(document.querySelector(".private-assets-notice")?.textContent??"");');
    assert.equal(await browser.exec('return document.querySelectorAll(arguments[0]).length;',list),0);
    await browser.screenshot('restored-directory-revoked');

    const traffic=fixture.requests.filter(row=>row.layer==='worker'&&row.route?.startsWith('file_'));
    assert.ok(traffic.every(row=>row.noStore));
    assert.ok(traffic.some(row=>row.route==='file_catalog'&&row.status===403));
    assert.equal(new Set(fixture.traces).size,fixture.traces.length);
    for(const {file} of fixture.entries){
      assert.ok(fixture.evidence.some(row=>row.assetId===file.assetId&&row.nativeVersion===file.nativeVersion&&row.sha256===file.sha256));
    }
    return {browser:browser.native.info,downloads,catalog:traffic.filter(row=>row.route==='file_catalog').length,
      content:traffic.filter(row=>row.route==='file_content').length,nativeReads:fixture.evidence.length,
      staticRequests:fixture.requests.filter(row=>row.layer==='worker-static').length,passed:true};
  });
}finally{
  try{if(fixture){await fixture.close();closed=true;}}
  finally{
    writeFileSync(join(evidence,kind+'-receipt.json'),JSON.stringify({synthetic:true,result,downloads,closed,
      requests:fixture?.requests,native:fixture?.evidence},null,2)+'\n',{mode:0o600});
  }
}
