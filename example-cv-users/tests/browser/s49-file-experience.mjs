import assert from 'node:assert/strict';
import {chmodSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openS49Browser} from '../../scripts/s49/browser.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {realAuthority,TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from '../fixtures/private-assets.mjs';
import {PDFDocument,PDFName,rgb} from 'pdf-lib';
import {fixtureWebp,sizedPdfParts} from '../fixtures/s49-local-media.mjs';
import {runtime} from '../runtime.mjs';

const kind=process.argv[2], evidence=process.env.S49_EVIDENCE;
assert.ok(['chrome','safari'].includes(kind));
if(evidence)mkdirSync(evidence,{recursive:true,mode:0o700});
const root=mkdtempSync(join(tmpdir(),'ecv-s49-experience-'));
const production='https://admin.example-cv.com', project='makwjnbubmrmopjhzror';
const testAuth=await realAuthority({url:'https://'+project+'.supabase.co'});
const mib=1024*1024, imageLimit=10*mib, pdfLimit=20*mib;
const network=[];
let worker,browser,releaseHead,headDispatched=false;
const headGate=new Promise(resolve=>{releaseHead=resolve;});
try{
  worker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},budget:{http(){}},
    recordHttp(){},recordDispatched(){},makeRuntime(){
      const mf=runtime({bindings:{USERS_MODE:'production',USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_PROJECT_REF:project,
        USERS_SUPABASE_URL:'https://'+project+'.supabase.co',USERS_APP_ORIGIN:production,USERS_PUBLISHABLE_KEY:TEST_KEY},
      outboundService:request=>testAuth.fetch(request)});
      return {ready:mf.ready,dispose:()=>mf.dispose(),async dispatchFetch(target,init){
        const url=new URL(target),headers=new Headers(init.headers);
        if(headers.get('origin')===url.origin)headers.set('origin',production);
        network.push({path:url.pathname,method:init.method,body:!!init.body});
        if(url.pathname==='/dashboard/files'&&init.method==='HEAD'&&!headDispatched){
          headDispatched=true;
          await headGate;
        }
        return mf.dispatchFetch(production+url.pathname+url.search,{...init,headers});
      }};
    },
  });
  browser=await openS49Browser({kind,origin:worker.origin,evidence});
  const {native,exec,ready,click,fill,screenshot,login,attach}=browser;
  async function loginAs(name){
    const email='user-'+name+'@example.invalid';
    if(kind==='chrome')return login({email,password:TEST_PASSWORD});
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
  async function button(label,scope='body'){
    await ready(`return [...document.querySelector(arguments[1]).querySelectorAll('button')]
      .some(x=>x.textContent.trim()===arguments[0]&&!x.disabled&&x.getClientRects().length);`,label,scope);
    await exec(`[...document.querySelector(arguments[1]).querySelectorAll('button')]
      .find(x=>x.textContent.trim()===arguments[0]&&!x.disabled&&x.getClientRects().length).click();`,label,scope);
  }
  async function nav(href){
    const selector='.dashboard-nav-item[href="'+href+'"]';
    await ready('return !!document.querySelector(arguments[0])',selector);
    await click(selector);
  }
  const readyFiles=()=>ready(`return !!document.querySelector('section[aria-label="头像"] input[type=file]')&&
    !document.querySelector('.media-workspace [role=status]');`);
  const image=async(name,width,height,scope='body')=>ready(`return [...document.querySelector(arguments[3]).querySelectorAll('img')]
    .some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===arguments[1]&&i.naturalHeight===arguments[2]&&i.src.startsWith('blob:'));`,name,width,height,scope);
  const count=n=>ready('return document.querySelectorAll(".media-file-list li").length===arguments[0]',n);
  const status=text=>ready(`return document.querySelector('.media-feedback')?.textContent.includes(arguments[0]);`,text);
  const choose=label=>ready('return [...document.querySelectorAll("input[type=file]")].some(i=>i.getAttribute("aria-label")===arguments[0]&&!i.disabled)',label);
  const portrait='section[aria-label="头像"]';
  const zh='section[aria-label="中文简历 PDF"]';
  const en='section[aria-label="英文简历 PDF"]';
  const menu=()=>click('.media-session-options summary');
  async function chooseValue(selector,value){
    await ready('return !!document.querySelector(arguments[0])',selector);
    await exec(`const input=document.querySelector(arguments[0]);input.value=arguments[1];
      input.dispatchEvent(new Event('change',{bubbles:true}));`,selector,value);
  }
  async function previewPortrait(selector,photo){
    await ready(`
      const ring=document.querySelector(arguments[0]);if(!ring)return false;
      const image=ring.querySelector('img[data-photo-ready]'),style=getComputedStyle(ring);
      if(!arguments[1])return !image&&style.borderTopWidth==='1px'&&style.borderRadius==='50%'&&ring.textContent.trim().length>0;
      return image?.complete&&image.naturalWidth>0&&style.borderTopWidth==='0px'&&style.borderRadius==='0px'&&
        style.overflow==='visible'&&getComputedStyle(image).objectFit==='contain'&&ring.textContent.trim()==='';
    `,selector,photo);
  }
  async function profilePhoto(navigate=true){
    if(navigate)await nav('/dashboard/editor#profile');
    await previewPortrait('.editor-preview .public-portrait',true);
    assert.equal(await exec(`
      const slot=document.querySelector('.media-slot-portrait');
      const button=slot.querySelector('button').getBoundingClientRect(),select=slot.querySelector('select').getBoundingClientRect();
      return getComputedStyle(slot).backgroundColor==='rgba(0, 0, 0, 0)'&&
        Math.abs(button.height-select.height)<1&&Math.abs(button.top-select.top)<1&&
        getComputedStyle(slot.querySelector('select')).appearance==='none';
    `),true);
  }
  async function clear(){
    if(!await exec('return document.querySelector(".media-session-options").open'))await menu();
    await button('清除本地文件');
    await count(0);
  }
  function headCount(){
    return network.filter(({method,path})=>method==='HEAD'&&path==='/dashboard/files').length;
  }
  async function assign(scope,name){
    await exec(`const select=document.querySelector(arguments[0]+' select');
      select.value=[...select.options].find(option=>option.textContent===arguments[1]).value;
      select.dispatchEvent(new Event('change',{bubbles:true}));`,scope,name);
  }
  async function dataFromCanvasWithExif(){
    await exec(`
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=384;
      const g=canvas.getContext('2d'),pixels=g.createImageData(640,384);
      let seed=16371;
      for(let i=0;i<pixels.data.length;i+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        pixels.data[i]=seed>>>24;pixels.data[i+1]=(seed>>>17)&255;
        pixels.data[i+2]=(seed>>>9)&255;pixels.data[i+3]=255;
      }
      g.putImageData(pixels,0,0);
      for(const [x,y,color] of [[0,0,'#fa1616'],[568,0,'#16ed36'],[0,312,'#1239ff'],[568,312,'#f5e223']]){
        g.fillStyle=color;g.fillRect(x,y,72,72);
      }
      canvas.toBlob(async blob=>{
        const exif=Uint8Array.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000'.match(/../g),x=>parseInt(x,16));
        const photo=new Uint8Array(await blob.arrayBuffer());
        window.s49Jpeg=new Blob([photo.subarray(0,2),exif,photo.subarray(2)],{type:'image/jpeg'});
      },'image/jpeg',.92);`);
    await ready('return window.s49Jpeg?.size>65536');
  }
  async function generatedFile(label,generator,...args){
    await choose(label);
    await exec(`const label=arguments[0], input=[...document.querySelectorAll('input[type=file]')]
      .find(field=>field.getAttribute('aria-label')===label);
      const file=(${generator})(...Array.from(arguments).slice(1));
      const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));`,label,...args);
  }
  const sizedJpeg=`(size,name)=>{
    if(!size)return new File([window.s49Jpeg],name,{type:'image/jpeg'});
    const blocks=[];
    for(let available=size-window.s49Jpeg.size;available>0;){
      let length=Math.min(65537,available);
      if(available-length>0&&available-length<4)length-=4;
      const marker=new Uint8Array(length);marker.set([255,239,(length-2)>>>8,(length-2)&255]);
      blocks.push(marker);available-=length;
    }
    return new File([window.s49Jpeg.slice(0,2),...blocks,window.s49Jpeg.slice(2)],name,{type:'image/jpeg'});
  }`;
  const exactPdf=`(part,name)=>new File([part.before,new Uint8Array(part.contentLength).fill(32),part.after],name,{type:'application/pdf'})`;

  await native.navigate('/dashboard/files');
  await ready('return location.pathname==="/login"&&!document.querySelector(".media-workspace")');
  assert.equal(headCount(),0);
  await loginAs('a');
  await nav('/dashboard/files');
  await ready('return document.body.textContent.includes("正在核对工作区")');
  assert.equal(await exec('return !!document.querySelector(".media-workspace input[type=file]")'),false);
  releaseHead();
  await readyFiles();
  assert.equal(headCount(),1);
  assert.equal(await exec('return document.body.textContent.includes("进入本地文件体验")'),false);
  assert.equal(await exec(`return getComputedStyle(document.querySelector('.media-file-input')).display;`),'none');

  assert.equal(await exec('return document.querySelector(".media-workspace h1").textContent'),'文件管理');
  await nav('/dashboard/editor#profile');
  await previewPortrait('.editor-preview .public-portrait',false);
  const emptyBounds=await exec('const r=document.querySelector(".editor-preview .public-portrait").getBoundingClientRect();return [r.width,r.height];');
  await screenshot('profile-no-portrait');
  await attach('选择头像',fixturePng,'原头像.png','image/png');
  await profilePhoto(false);
  const loadedBounds=await exec('const r=document.querySelector(".editor-preview .public-portrait").getBoundingClientRect();return [r.width,r.height];');
  assert.deepEqual(loadedBounds,emptyBounds);
  await screenshot('profile-png');
  await nav('/dashboard/files');
  await image('原头像.png',96,96,portrait);
  await attach('更换头像',fixturePng,'伪造.jpg','image/jpeg');
  await status('文件无法使用');
  await attach('更换头像',fixturePng.subarray(0,-2),'损坏.png','image/png');
  await status('文件无法使用');
  await attach('更换头像',fixtureWebp.subarray(0,-2),'损坏.webp','image/webp');
  await status('文件无法使用');
  await attach('更换头像',fixtureWebp,'未支持.avif','image/avif');
  await status('文件无法使用');
  await attach('更换头像',fixtureWebp,'未支持.heic','image/heic');
  await status('文件无法使用');
  await count(1);

  await dataFromCanvasWithExif();
  await generatedFile('更换头像',sizedJpeg,0,'手机照片.JPG');
  await image('手机照片.JPG',384,640,portrait);
  assert.equal(await exec(`const image=document.querySelector(arguments[0]+' img');
    const canvas=document.createElement('canvas');canvas.width=384;canvas.height=640;
    const context=canvas.getContext('2d');context.drawImage(image,0,0);
    const [rTopLeft,gTopLeft,bTopLeft]=context.getImageData(12,12,1,1).data;
    const [rTopRight,gTopRight,bTopRight]=context.getImageData(372,12,1,1).data;
    return bTopLeft>170&&rTopLeft<90&&gTopLeft<90&&rTopRight>170&&gTopRight<90&&bTopRight<90;`,portrait),true,'EXIF rotation direction');
  await ready(`return [...document.querySelectorAll('.media-file-list li')].some(row=>
    row.textContent.includes('手机照片.JPG')&&row.textContent.includes('JPEG')&&row.textContent.includes('KiB'));`);
  await screenshot('jpeg-exif-portrait');
  await generatedFile('更换头像',sizedJpeg,imageLimit,'上限.jpg');
  await image('上限.jpg',384,640,portrait);
  await generatedFile('更换头像',sizedJpeg,imageLimit+1,'超限.jpg');
  await status('文件无法使用');
  await count(3);
  await attach('更换头像',fixtureWebp,'新头像.webp','image/webp');
  await image('新头像.webp',72,48,portrait);
  await profilePhoto();
  await screenshot('profile-webp');
  await button('移除头像',portrait);
  await previewPortrait('.editor-preview .public-portrait',false);
  await assign(portrait,'手机照片.JPG');
  await profilePhoto(false);
  await exec(`const img=document.querySelector('.editor-preview .public-portrait img');
    img.dispatchEvent(new Event('error'));`);
  await previewPortrait('.editor-preview .public-portrait',false);
  await nav('/dashboard/files');
  await image('手机照片.JPG',384,640,portrait);

  async function samplePdf(languages,colors){
    const doc=await PDFDocument.create();
    for(const [index,name] of languages.entries()){
      const page=doc.addPage([400,600]);
      page.drawText(name,{x:28,y:549,size:18});
      page.drawRectangle({x:100,y:220,width:200,height:160,color:colors[index]});
      page.node.delete(PDFName.of('Annots'));
    }
    return doc.save({useObjectStreams:false});
  }
  const pdfZh=await samplePdf(['ZH sample page 1','ZH sample page 2'],[rgb(.8,.1,.05),rgb(.1,.1,.85)]);
  const pdfEn=await samplePdf(['EN sample'],[rgb(.05,.65,.15)]);
  const attachPdf=async(scope,label,bytes,name)=>{
    // PDF inputs use identical visible labels by design. Scope the synthetic selection.
    await ready(`return !!document.querySelector(arguments[0]+' input[aria-label="'+arguments[1]+'"]');`,scope,label);
    await exec(`const [scope,label,b64,name]=arguments;
      const input=document.querySelector(scope+' input[aria-label="'+label+'"]');
      const transfer=new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],name,{type:'application/pdf'}));
      input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));`,scope,label,Buffer.from(bytes).toString('base64'),name);
  };
  const fileName=async(scope,name)=>ready(`return document.querySelector(arguments[0]+' strong')?.textContent===arguments[1];`,scope,name);
  await attachPdf(zh,'选择文件',pdfZh,'本地简历.pdf');
  await fileName(zh,'本地简历.pdf');
  await attachPdf(en,'选择文件',pdfEn,'Resume.pdf');
  await fileName(en,'Resume.pdf');
  await exec(`window.s49Renderers=[];
    window.Worker=class extends Worker{
      constructor(url,options){super(url,options);if(String(url).includes('pdf.worker.min.')){
        this.evidence={stopped:false,url:String(url)};window.s49Renderers.push(this.evidence);
      }}
      terminate(){if(this.evidence)this.evidence.stopped=true;super.terminate();}
    };`);
  async function renderedPage(page,color){
    await ready(`const node=document.querySelector('.local-pdf-dialog[open] canvas');
      if(!node||node.hidden||node.getAttribute('aria-label')!==arguments[0])return false;
      const pixel=node.getContext('2d').getImageData(Math.floor(node.width/2),Math.floor(node.height/2),1,1).data;
      return pixel[arguments[1]]>125&&pixel[arguments[1]]>pixel[(arguments[1]+1)%3]+80&&node.width*node.height<=4000000;`,'PDF 第 '+page+' 页',color);
  }
  const dialog='.local-pdf-dialog[open]';
  const startView=where=>button('查看',where);
  if(kind==='chrome')await exec(`const style=document.createElement('style');
    style.textContent='.local-pdf-pane::-webkit-scrollbar{width:24px;height:24px}';
    document.head.append(style);`);
  await startView(zh);
  await renderedPage(1,0);
  await screenshot('pdf-chinese-page-1');
  await button('下一页',dialog);
  await renderedPage(2,2);
  await exec(`const zoom=document.querySelector('.local-pdf-dialog select');zoom.value='150';zoom.dispatchEvent(new Event('change',{bubbles:true}));`);
  await renderedPage(2,2);
  await ready('return parseFloat(document.querySelector(".local-pdf-dialog canvas").style.width)===600');
  if(kind==='chrome'){
    const pane='.local-pdf-dialog .local-pdf-pane';
    await ready('const p=document.querySelector(arguments[0]);return p.offsetWidth-p.clientWidth>=24&&p.scrollHeight>p.clientHeight;',pane);
    const retainedHeight=await exec(`const p=document.querySelector(arguments[0]),c=p.querySelector('canvas');
      c.hidden=true;
      const height=c.getBoundingClientRect().height;
      c.hidden=false;
      return height;`,pane);
    assert.ok(retainedHeight>0,'Hiding a PDF during repaint must preserve its layout');
  }
  await screenshot('pdf-chinese-page-2');
  await chooseValue(dialog+' select','width');
  await renderedPage(2,2);
  await button('上一页',dialog);
  await renderedPage(1,0);
  if(kind==='chrome'){
    const download=await native.privateDownload('本地简历.pdf',undefined,'下载',dialog);
    assert.equal(download.name,'本地简历.pdf');
    assert.deepEqual(download.bytes,Buffer.from(pdfZh));
  }
  await native.escape();
  await ready('return !document.querySelector(".local-pdf-dialog[open]")&&window.s49Renderers[0]?.stopped');
  assert.equal(await exec('return document.activeElement?.getAttribute("aria-label")'),'查看 PDF：本地简历.pdf');
  await startView(en);
  await renderedPage(1,1);
  await screenshot('pdf-english');
  await button('关闭',dialog);
  const directoryPdf='.media-directory .media-file-list li button[aria-label="查看 PDF：Resume.pdf"]';
  await click(directoryPdf);
  await renderedPage(1,1);
  await button('关闭',dialog);
  await ready('return window.s49Renderers.length===3&&window.s49Renderers.every(worker=>worker.stopped)');
  await exec(`const NormalWorker=window.Worker;
    window.Worker=class extends NormalWorker{constructor(url,options){
      if(String(url).includes('pdf.worker.min.')){window.Worker=NormalWorker;throw Error('synthetic PDF unavailability');}
      super(url,options);
    }};`);
  await startView(en);
  await ready('return document.querySelector(".local-pdf-dialog [role=alert]")?.textContent.includes("无法预览")');
  await button('关闭',dialog);

  await attachPdf(en,'替换文件',await fixturePdf(true),'活动内容.pdf');
  await status('文件无法使用');
  await fileName(en,'Resume.pdf');

  for(const [title,scope,name,bytes] of [['中文简历 PDF',zh,'本地简历.pdf',pdfZh],['英文简历 PDF',en,'Resume.pdf',pdfEn]]){
    if(kind==='chrome'){
      const download=await native.privateDownload(title,undefined,'下载','section.media-slot');
      assert.equal(download.name,name);
      assert.deepEqual(download.bytes,Buffer.from(bytes));
    }else{
      await exec(`const original=HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click=function(){
          if(!this.href.startsWith('blob:'))return original.call(this);
          HTMLAnchorElement.prototype.click=original;
          const name=this.download;
          fetch(this.href).then(r=>r.arrayBuffer()).then(bytes=>{
            window.s49LocalDownload=[name,btoa(String.fromCharCode(...new Uint8Array(bytes)))];
          });
        };`);
      await button('下载',scope);
      await ready('return window.s49LocalDownload?.[0]===arguments[0]',name);
      assert.deepEqual(Buffer.from(await exec('return window.s49LocalDownload[1]'),'base64'),Buffer.from(bytes));
    }
  }
  await attachPdf(zh,'替换文件',pdfZh,'新版中文简历.pdf');
  await fileName(zh,'新版中文简历.pdf');
  await attachPdf(en,'替换文件',pdfEn,'Resume revised.pdf');
  await fileName(en,'Resume revised.pdf');
  await click(en+' .media-action-menu summary');
  await button('移除简历',en);
  await ready(`return !document.querySelector(arguments[0]+' strong');`,en);
  await assign(en,'Resume revised.pdf');
  await fileName(en,'Resume revised.pdf');

  await attach('添加素材',fixtureWebp,'项目素材.webp','image/webp');
  await count(9);
  await screenshot('media-center-and-bilingual-pdfs');
  await nav('/dashboard/editor#profile');
  await ready('return location.pathname==="/dashboard/editor"&&!!document.querySelector(".editor-preview img.private-asset-image")');
  await screenshot('portrait-editor');
  await click('.dashboard-header .dashboard-preview-button');
  await ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===384&&i.naturalHeight===640)');
  const fullPortrait='.site-preview-dialog[open] .public-portrait';
  await previewPortrait(fullPortrait,true);
  await screenshot('jpeg-full-preview');
  await chooseValue('dialog[open] select[aria-label="设备"]','mobile');
  await chooseValue('dialog[open] select[aria-label="内容语言"]','en');
  await ready('return document.querySelector(".site-preview-dialog[open] .public-preview")?.lang==="en"');
  await previewPortrait(fullPortrait,true);
  await screenshot('jpeg-mobile-full-preview');
  const widthInput='dialog[open] input[aria-label="宽度"]';
  await exec('document.querySelector(arguments[0]).focus()',widthInput);
  await fill(widthInput,'750');
  await exec('document.querySelector(arguments[0]).blur()',widthInput);
  await ready('return document.querySelector("dialog[open] select[aria-label=设备]").value==="custom"');
  await click('.site-preview-appearance-toggle');
  for(const [index,palette] of ['default','evergreen','indigo','white','custom'].entries()){
    await exec('document.querySelectorAll(".site-preview-palettes input")[arguments[0]].click()',index);
    await ready('return document.querySelector(".site-preview-dialog[open] .public-preview").dataset.previewPalette===arguments[0]',palette);
    await previewPortrait(fullPortrait,true);
  }
  await screenshot('jpeg-custom-theme');
  await chooseValue('dialog[open] select[aria-label="内容语言"]','zh');
  await chooseValue('dialog[open] select[aria-label="设备"]','desktop');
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
  const projectSelector='[data-entry-id="'+project1+'"] .media-slot';
  await screenshot('project-before');
  await click(projectSelector+' .media-action-menu summary');
  const device=projectSelector+' .media-action-menu > div > button:first-of-type';
  const projectPng=join(root,'设备选图.png');
  writeFileSync(projectPng,fixtureReplacementPng);
  // Safari WebDriver requires the selected synthetic fixture to be world-readable.
  chmodSync(projectPng,0o644);
  await native.fileFromDisk(device,projectSelector+' input[type=file]',projectPng);
  await image('设备选图.png',48,48,projectSelector);
  await screenshot('project-device-upload');
  await assign(projectSelector,'项目素材.webp');
  await image('项目素材.webp',72,48,projectSelector);
  await screenshot('project-editor');
  await click(add);
  await ready('return document.querySelectorAll(".editor-records .record-list > li").length===2');
  const other=await exec('return [...document.querySelectorAll(".editor-records .record-list > li")].find(e=>e.dataset.entryId!==arguments[0]).dataset.entryId',project1);
  await fill('[data-entry-id="'+other+'"] [data-edit-field=title][data-edit-locale=zh]','另一个项目');
  await exec(`[...document.querySelector('[data-entry-id="'+arguments[0]+'"]').querySelectorAll('.record-actions button')].find(e=>e.textContent==='上移').click()`,other);
  await click('.dashboard-header .dashboard-preview-button');
  await ready(`
    const [other,first]=arguments, projects=document.querySelector('dialog[open] [data-site-section=projects]');
    const row=projects?.querySelector('[data-preview-entry="'+first+'"]');
    return projects?.querySelector('article')?.dataset.previewEntry===other&&row?.querySelector('img')?.naturalWidth===72;
  `,other,project1);
  await screenshot('webp-full-preview');
  await click('dialog[open] .site-preview-close');
  await ready('return !document.querySelector("dialog[open]")');
  await nav('/dashboard/files');
  await count(10);
  await ready(`return [...document.querySelectorAll('.media-file-list li')].some(row=>
    row.textContent.includes('项目素材.webp')&&row.textContent.includes('本地地图项目'));`);
  assert.equal(headCount(),1);
  if(kind==='chrome'&&evidence){
    await native.fullShot(join(evidence,'chrome-media-center-full.png'));
    await native.viewport({width:390,height:844});
    assert.equal(await exec('return document.documentElement.scrollWidth<=innerWidth'),true);
    await native.fullShot(join(evidence,'chrome-media-center-mobile.png'));
    await native.viewport({width:1440,height:940});
  }else{
    await screenshot('media-center-full');
  }
  const imageView=await exec('return document.querySelector(".media-directory button[aria-expanded]")?.getAttribute("aria-label")');
  await click('.media-directory button[aria-label='+JSON.stringify(imageView)+']');
  await ready('return !!document.querySelector(".media-inspection img")');
  await nav('/dashboard/editor#projects');
  const row='[data-entry-id="'+project1+'"]';
  await ready('return !!document.querySelector(arguments[0]+" .record-title")',row);
  await click(row+' .record-title');
  await image('项目素材.webp',72,48,projectSelector);
  await fill(row+' [data-edit-field="title"][data-edit-locale="zh"]','重命名后的项目');
  await nav('/dashboard/files');
  const used=title=>ready(`return [...document.querySelectorAll('.media-directory li')].some(row=>
    row.querySelector('strong')?.textContent==='项目素材.webp'&&row.querySelector('.media-use')?.textContent===arguments[0]);`,title);
  await used('重命名后的项目');
  await nav('/dashboard/editor#projects');
  await ready('return !!document.querySelector(arguments[0]+" .record-delete")',row);
  await click(row+' .record-delete');
  await button('确认删除');
  await ready('return !document.querySelector(arguments[0])',row);
  await nav('/dashboard/files');
  await used('未引用');
  await count(10);

  await ready('return !document.querySelector(".media-section[aria-labelledby=media-projects] > header > button")');
  const blobUrl=await exec('return document.querySelector(arguments[0]+" img").src',portrait);
  await clear();
  await exec('void fetch(arguments[0]).then(()=>window.s49Revoked=false,()=>window.s49Revoked=true)',blobUrl);
  await ready('return window.s49Revoked===true');
  assert.equal(headCount(),1);

  for(let i=0;i<5;i++){
    const label=i<2?'选择文件':'替换文件';
    await generatedFile(label,exactPdf,sizedPdfParts(pdfLimit),'边界测试 '+i+'.pdf');
    await count(i+1);
  }
  await ready(`return document.querySelector('.media-directory').textContent.includes('100 MiB / 100 MiB');`);
  await generatedFile('替换文件',exactPdf,sizedPdfParts(pdfLimit+1),'超限.pdf');
  await status('文件无法使用');
  await attach('选择头像',fixturePng,'超过总容量.png','image/png');
  await status('总容量上限');
  await count(5);
  await clear();

  // Dispatch the small, previously validated synthetic PNG through the actual
  // chooser 65 times, waiting for the UI on each iteration without transferring files.
  await exec(`
    void (async () => {
      const png=Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0));
      for(let i=0;i<=64;i++){
        const input=document.querySelector('section[aria-label="头像"] input[type=file]');
        const transfer=new DataTransfer();transfer.items.add(new File([png],'容量 '+i+'.png',{type:'image/png'}));
        input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
        if(i===64)break;
        for(let wait=0;document.querySelectorAll('.media-file-list li').length<i+1;wait++){
          if(wait>=100){window.s49CountFailure=i+1;return;}
          await new Promise(resolve=>setTimeout(resolve,25));
        }
      }
      window.s49CountComplete=true;
    })();`,fixturePng.toString('base64'));
  await ready('return window.s49CountComplete===true||typeof window.s49CountFailure==="number"');
  assert.equal(await exec('return window.s49CountFailure??null'),null);
  await count(64);
  await status('数量或总容量上限');

  if(!await exec('return document.querySelector(".media-session-options").open'))await menu();
  await button('结束本地文件会话');
  await ready('return !document.querySelector(".media-workspace input[type=file]")');
  await nav('/account');
  await ready('return location.pathname==="/account"');
  await nav('/dashboard/files');
  await ready('return document.body.textContent.includes("本地文件会话已结束")');
  assert.equal(headCount(),1);
  await button('恢复文件操作');
  await readyFiles();
  await count(0);
  assert.equal(headCount(),2);
  await attach('选择头像',fixturePng,'刷新清除.png','image/png');
  await count(1);
  await native.reload();
  await readyFiles();
  await count(0);
  assert.equal(headCount(),3);
  await attach('选择头像',fixturePng,'会话变化清除.png','image/png');
  await count(1);
  await exec(`window.s49BeforeSessionChange=true;
    const channel=new BroadcastChannel('ecv-workspace-session');
    channel.postMessage({type:'changed',source:'browser-session-test'});channel.close();`);
  await ready('return !window.s49BeforeSessionChange&&!!document.querySelector(".media-workspace input[type=file]")');
  await count(0);
  assert.equal(headCount(),4);
  assert.equal(await exec('return Object.keys(sessionStorage).some(k=>k.startsWith("ecv-private-file-operation:"))'),false);

  await attach('选择头像',fixturePng,'登出清除.png','image/png');
  await count(1);
  if(kind==='chrome'){
    const tab=await native.openTab('/account');
    try{
      await tab.click('button:has-text("退出登录")');
      await tab.waitFor('.account-form');
      await ready('return location.pathname==="/login"&&!document.querySelector(".media-workspace")');
    }finally{await tab.close();}
  }else{
    await exec(`void fetch('/api/account/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})
      .then(r=>{if(r.ok)location.assign('/login');});`);
  }
  await ready('return location.pathname==="/login"');
  await loginAs('b');
  await nav('/dashboard/files');
  await readyFiles();
  await count(0);
  const forbidden=network.filter(r=>/^\/(?:api\/(?:files|assets|sites)|storage\/v1)(?:\/|$)/.test(r.path));
  assert.deepEqual(forbidden,[]);
  const bodies=network.filter(r=>r.body);
  assert.ok(bodies.every(r=>/^\/api\/account\/(?:login|logout)$/.test(r.path)));
  const result={browser:native.info,mode:'production-shaped local fixture',fileRequests:forbidden.length,
    nonAccountRequestBodies:bodies.filter(r=>!r.path.startsWith('/api/account/')).length,
    verifiedWorkspaceHeads:headCount(),imageLimit,pdfLimit,totalLimit:100*mib,fileCount:64,pdfViewer:true,projectNativePicker:true,portraitFallback:true,previewPalettes:5,projectRenameDelete:true,
    formats:['PNG','JPEG','WebP','PDF'],exifOrientation:true,accountSwitch:true,refresh:true,passed:true};
  if(evidence)writeFileSync(join(evidence,kind+'-experience.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(result));
}catch(error){
  if(evidence)writeFileSync(join(evidence,kind+'-failure.json'),JSON.stringify({
    message:error.message,requests:network.map(({path,method})=>({path,method})),
    location:await browser?.exec(`return {path:location.pathname,hash:location.hash,
      notice:document.querySelector('.media-feedback')?.textContent,
      pdf:document.querySelector('.local-pdf-dialog')?.textContent,
      canvas:(()=>{const c=document.querySelector('.local-pdf-dialog canvas');return c?[c.hidden,c.width,c.height,c.width&&c.height?[...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data]:[]]:null;})(),
      workers:window.s49Renderers?.map(x=>({stopped:x.stopped})),
      heading:document.querySelector('.editor-heading h1')?.textContent};`).catch(()=>undefined),
  },null,2)+'\n',{mode:0o600});
  throw error;
}finally{
  releaseHead();
  try{await browser?.close();}finally{
    try{if(worker)assert.equal(await worker.close(),true);}finally{rmSync(root,{recursive:true,force:true});}
  }
}
