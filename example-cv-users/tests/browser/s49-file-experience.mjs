import assert from 'node:assert/strict';
import {chmodSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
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
    await ready(`return [...(document.querySelector(arguments[1])?.querySelectorAll('button')??[])]
      .some(x=>x.textContent.trim()===arguments[0]&&!x.disabled&&x.getClientRects().length);`,label,scope);
    await exec(`[...document.querySelector(arguments[1]).querySelectorAll('button')]
      .find(x=>x.textContent.trim()===arguments[0]&&!x.disabled&&x.getClientRects().length).click();`,label,scope);
  }
  async function nav(href){
    const selector='.dashboard-nav-item[href="'+href+'"]';
    await ready('return !!document.querySelector(arguments[0])',selector);
    const expected=await exec('const u=new URL(arguments[0],location.href);return [u.pathname,u.hash];',href);
    await click(selector);
    await ready('return location.pathname===arguments[0]&&location.hash===arguments[1]',...expected);
  }
  async function siteText(){
    const editor=await exec('return location.pathname==="/dashboard/editor"');
    await nav(editor?'#contact':'/dashboard/editor#contact');
    await button('网站文字','.editor-contact-areas');
    await ready('return location.hash==="#site-text"');
  }
  const readyFiles=()=>ready(`return !!document.querySelector('section[aria-label="头像"] input[type=file]')&&
    !document.querySelector('.media-workspace [role=status]');`);
  const image=async(name,width,height,scope='body')=>ready(`return [...document.querySelector(arguments[3]).querySelectorAll('img')]
    .some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===arguments[1]&&i.naturalHeight===arguments[2]&&i.src.startsWith('blob:'));`,name,width,height,scope);
  const count=n=>ready('return document.querySelectorAll(".media-directory > .media-file-list > li").length===arguments[0]',n);
  const status=text=>ready(`return document.querySelector('.media-feedback')?.textContent.includes(arguments[0]);`,text);
  const choose=label=>ready('return [...document.querySelectorAll("input[type=file]")].some(i=>i.getAttribute("aria-label")===arguments[0]&&!i.disabled)',label);
  const portrait='section[aria-label="头像"]';
  const zh='section[aria-label="中文简历 PDF"]';
  const en='section[aria-label="英文简历 PDF"]';
  const menu=()=>button('本地文件管理');
  const menuOpen='.media-action-panel:popover-open';
  async function nativeInput(scope,label,path){
    const selectors=await exec(`const [scope,label]=arguments;
      const root=document.querySelector(scope);
      const input=[...root.querySelectorAll('input[type=file]')].find(node=>node.getAttribute('aria-label')===label);
      if(!input)throw Error('missing file input: '+label);
      input.dataset.testChooser='active';
      input.previousElementSibling.dataset.testChooser='trigger';
      return ['button[data-test-chooser=trigger]','input[data-test-chooser=active]'];`,scope,label);
    await ready('return !!document.querySelector(arguments[0])?.getClientRects().length&&getComputedStyle(document.querySelector(arguments[0])).visibility==="visible"',selectors[0]);
    await native.fileFromDisk(...selectors,path);
    await exec(`for(const node of document.querySelectorAll('[data-test-chooser]'))delete node.dataset.testChooser;`);
  }
  async function downloadBytes(scope,name,bytes,buttonLabel='下载'){
    if(kind==='chrome'){
      const [heading,scopeName]=await exec(`const area=document.querySelector(arguments[0]);
        return [area.querySelector('h2,h3')?.textContent??'',arguments[0]];`,scope);
      if(heading){
        const result=await native.privateDownload(heading,undefined,buttonLabel,scopeName);
        assert.equal(result.name,name);
        assert.deepEqual(result.bytes,Buffer.from(bytes));
        return;
      }
    }
    await exec(`window.s49LocalDownload=undefined;
      const original=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){
        if(!this.href.startsWith('blob:'))return original.call(this);
        HTMLAnchorElement.prototype.click=original;
        const name=this.download;
        fetch(this.href).then(r=>r.arrayBuffer()).then(bytes=>{
          window.s49LocalDownload=[name,btoa(String.fromCharCode(...new Uint8Array(bytes)))];
        });
      };`);
    await button(buttonLabel,scope);
    await ready('return window.s49LocalDownload?.[0]===arguments[0]',name);
    assert.deepEqual(Buffer.from(await exec('return window.s49LocalDownload[1]'),'base64'),Buffer.from(bytes));
  }
  async function zoomGesture(pane,factor=1.28){
    const before=await exec('return Number.parseInt(document.querySelector("dialog[open] output").textContent)');
    if(kind==='chrome')await native.wheel(pane,-65,'Control');
    else{
      assert.equal(await exec(`const node=document.querySelector(arguments[0]);
        if(!('GestureEvent' in window))return false;
        const rect=node.getBoundingClientRect();
        return ['gesturestart','gesturechange','gestureend'].map((type,index)=>{
          const event=new Event(type,{bubbles:true,cancelable:true});
          Object.defineProperties(event,{scale:{value:index?arguments[1]:1},clientX:{value:rect.x+rect.width/2},clientY:{value:rect.y+rect.height/2}});
          return node.dispatchEvent(event);
        }).every(result=>result===false);`,pane,factor),true);
    }
    await ready('return Number.parseInt(document.querySelector("dialog[open] output").textContent)>arguments[0]',before);
  }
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
    const actual=await exec(`
      const slot=document.querySelector('.media-slot-portrait');
      const button=slot.querySelector('button').getBoundingClientRect(),select=slot.querySelector('.media-library-trigger').getBoundingClientRect();
      return {clear:getComputedStyle(slot).backgroundColor==='rgba(0, 0, 0, 0)',
        height:Math.round(button.height-select.height),top:Math.round(button.top-select.top),
        format:!!slot.querySelector('.media-format,.media-format-limit'),
        right:Math.round(slot.getBoundingClientRect().right-slot.querySelector('.media-slot-actions').getBoundingClientRect().right)};
    `);
    assert.deepEqual(actual,{clear:true,height:0,top:0,format:false,right:0});
  }
  async function clear(){
    if(!await exec('return !!document.querySelector(".media-action-panel:popover-open")'))await menu();
    await button('清除本地文件');
    await button('确认清除','.media-file-dialog[open]');
    await count(0);
  }
  const realMenuGeometry=[];
  async function checkMenu(selector,name,position){
    await ready('return !!document.querySelector(arguments[0])',selector);
    if(position!==undefined)await exec(`const button=document.querySelector(arguments[0]);button.scrollIntoView({block:'center'});
      const r=button.getBoundingClientRect();window.scrollBy(0,r.top-innerHeight*arguments[1]);`,selector,position);
    await native.pointerClick(selector);
    await ready('return !!document.querySelector(".media-action-panel:popover-open[data-positioned]")');
    const measured=await exec(`const panel=document.querySelector('.media-action-panel:popover-open'),bounds=panel.getBoundingClientRect();
      const buttons=[...panel.children].filter(node=>node.matches('button')&&node.getClientRects().length).map(node=>node.getBoundingClientRect());
      return {height:bounds.height,top:bounds.top,bottom:bounds.bottom,right:bounds.right,left:bounds.left,
        viewport:[innerWidth,innerHeight],buttonTop:document.querySelector(arguments[0]).getBoundingClientRect().top,
        itemHeights:buttons.map(r=>r.height),gaps:buttons.slice(1).map((r,i)=>r.top-buttons[i].bottom),
        unused:bounds.height-buttons.reduce((sum,rect)=>sum+rect.height,0)};`,selector);
    assert.ok(measured.itemHeights.length>=2,JSON.stringify(measured));
    assert.ok(measured.unused>=0&&measured.unused<24&&measured.gaps.every(gap=>gap>=0&&gap<=4),JSON.stringify(measured));
    assert.ok(measured.left>=7&&measured.right<=measured.viewport[0]-7&&measured.top>=7&&measured.bottom<=measured.viewport[1]-7,JSON.stringify(measured));
    realMenuGeometry.push({name,...measured});
    await screenshot(name);
    await native.escape();
    await ready('return !document.querySelector(":popover-open")');
  }
  const directoryCount='.media-directory > .media-file-list > li';
  const failures='.media-failures li';
  const fileRow=(name,rows=directoryCount)=>exec(`const rows=[...document.querySelectorAll(arguments[1])];
    const index=rows.findIndex(row=>row.querySelector('strong')?.textContent===arguments[0]);
    return index<0?null:arguments[1]+':nth-child('+(index+1)+')';`,name,rows);
  const details='.media-file-dialog[open]';
  async function confirmDelete(name,{uses=[],cancel=false,failed=false}={}){
    const row=await fileRow(name,failed?failures:directoryCount);
    assert.ok(row,name);
    await native.pointerClick(row+' .media-delete-trigger');
    await ready('return !!document.querySelector(arguments[0])',details);
    assert.deepEqual(await exec(`return [...document.querySelectorAll('.media-delete-positions li')].map(li=>li.textContent)`),uses);
    if(uses.length>1)await screenshot(uses[0].includes('PDF')?'hotfix05-bilingual-delete':'hotfix05-shared-image-delete');
    await button(cancel?'取消':'确认删除',details);
    await ready('return !document.querySelector(arguments[0])',details);
    assert.equal(!!await fileRow(name,failed?failures:directoryCount),cancel,name);
  }
  function headCount(){
    return network.filter(({method,path})=>method==='HEAD'&&path==='/dashboard/files').length;
  }
  async function assign(scope,name){
    if(await exec('const root=document.querySelector(arguments[0]);return !!root.querySelector(".media-menu-trigger")&&!root.querySelector(":popover-open")',scope))
      await click(scope+' .media-menu-trigger');
    await click(scope+' .media-library-trigger');
    await ready('return !!document.querySelector(".media-library-dialog[open]")');
    const item=await exec(`const matches=[...document.querySelectorAll('.media-library-dialog[open] .media-library-item')];
      const index=matches.findIndex(button=>button.querySelector('strong').textContent===arguments[0]);
      return index<0?null:'.media-library-item:nth-child('+(index+1)+')';`,name);
    assert.ok(item,'File not offered in the library: '+name);
    await click(item);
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
  assert.ok(await exec('return document.querySelector(arguments[0]+" .media-format")?.textContent.includes("HEIC/HEIF")',portrait));
  await attach('选择头像',fixturePng,'原头像.png','image/png');
  await profilePhoto(false);
  const loadedBounds=await exec('const r=document.querySelector(".editor-preview .public-portrait").getBoundingClientRect();return [r.width,r.height];');
  assert.deepEqual(loadedBounds,emptyBounds);
  await screenshot('profile-png');
  await nav('/dashboard/files');
  await image('原头像.png',96,96,portrait);
  await attach('更换头像',fixturePng,'伪造.jpg','image/jpeg');
  await status('不一致');
  await attach('更换头像',fixturePng.subarray(0,-2),'损坏.png','image/png');
  await status('文件无法使用');
  await attach('更换头像',fixtureWebp.subarray(0,-2),'损坏.webp','image/webp');
  await status('文件无法使用');
  await attach('更换头像',fixtureWebp,'未支持.avif','image/avif');
  await status('不支持');
  await attach('更换头像',fixtureWebp,'未支持.heic','image/heic');
  await status('不一致');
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
  await ready(`return [...document.querySelectorAll('.media-directory > .media-file-list > li')].some(row=>
    row.textContent.includes('手机照片.JPG')&&row.textContent.includes('JPEG')&&row.textContent.includes('KiB'));`);
  await screenshot('jpeg-exif-portrait');
  await generatedFile('更换头像',sizedJpeg,imageLimit,'上限.jpg');
  await image('上限.jpg',384,640,portrait);
  await generatedFile('更换头像',sizedJpeg,imageLimit+1,'超限.jpg');
  await status('大小上限');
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
  const siteRows='.media-resumes-editor';
  await siteText();
  await ready('return document.querySelectorAll(arguments[0]+" .media-format").length===2',siteRows);
  assert.equal(await exec('return !!document.querySelector(".editor-preview .public-actions button.public-action")'),false);
  await screenshot('site-text-no-pdfs');
  await nav('/dashboard/files');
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
    await ready(`const node=[...document.querySelectorAll('.local-pdf-dialog[open] canvas')].find(canvas=>canvas.getAttribute('aria-label')===arguments[0]);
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
  const pdfPane=dialog+' .local-pdf-pane';
  if(kind==='chrome')await native.wheel(pdfPane,820);
  else{
    await exec('document.querySelector(arguments[0]).focus()',pdfPane);
    await native.scrollKey();
    await ready('return document.querySelector(arguments[0]).scrollTop>0',pdfPane);
    for(let i=0;i<3;i++){
      if(await exec('return document.querySelector(".local-pdf-page").textContent==="2 / 2"'))break;
      await native.scrollKey();
    }
  }
  await ready('return document.querySelector(".local-pdf-page").textContent==="2 / 2"');
  await renderedPage(2,2);
  await click(dialog+' button[aria-label="连续阅读"]');
  await ready('return document.querySelectorAll(".local-pdf-sheet").length===1&&document.querySelector(".local-pdf-sheet").dataset.viewerPage==="2"');
  await click(dialog+' button[aria-label="连续阅读"]');
  await ready('return document.querySelectorAll(".local-pdf-sheet").length===2&&document.querySelector(".local-pdf-page").textContent==="2 / 2"');
  await chooseValue(dialog+' select','125');
  await zoomGesture(pdfPane);
  await ready('return document.querySelector(".local-pdf-page").textContent==="2 / 2"');
  await click(dialog+' button[aria-label="缩小"]');
  await chooseValue(dialog+' select','150');
  await renderedPage(2,2);
  await ready(`return parseFloat(document.querySelector('.local-pdf-sheet[data-viewer-page="2"]').style.width)===600`);
  if(kind==='chrome'){
    await ready('const p=document.querySelector(arguments[0]);return p.offsetWidth-p.clientWidth>=24&&p.scrollHeight>p.clientHeight;',pdfPane);
    const retainedHeight=await exec(`const p=document.querySelector(arguments[0]),c=p.querySelector('canvas');
      c.hidden=true;
      const height=c.getBoundingClientRect().height;
      c.hidden=false;
      return height;`,pdfPane);
    assert.ok(retainedHeight>0,'Hiding a PDF during repaint must preserve its layout');
  }
  await screenshot('pdf-chinese-page-2');
  await button('适应宽度',dialog);
  await renderedPage(2,2);
  await button('适应页面',dialog);
  await renderedPage(2,2);
  await button('上一页',dialog);
  await renderedPage(1,0);
  await button('下一页',dialog);
  await renderedPage(2,2);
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
  const directoryPdf='.media-directory > .media-file-list > li button[aria-label="查看 PDF：Resume.pdf"]';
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
  await click(en+' .media-menu-trigger');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await button('移除简历',en);
  await ready(`return !document.querySelector(arguments[0]+' strong');`,en);
  await assign(en,'Resume revised.pdf');
  await fileName(en,'Resume revised.pdf');

  await button('添加素材','.media-directory');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await native.escape();
  await ready('return !document.querySelector(arguments[0])',menuOpen);
  await button('添加素材','.media-directory');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await native.clickAt(4,120);
  await ready('return !document.querySelector(arguments[0])',menuOpen);
  await button('添加素材','.media-directory');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await click(en+' .media-menu-trigger');
  await ready('return document.querySelectorAll(arguments[0]).length===1&&!!document.querySelector(arguments[1]+" "+arguments[0])',menuOpen,en);
  await native.escape();
  await ready('return !document.querySelector(arguments[0])',menuOpen);
  const genericPdf=await samplePdf(['Unassigned sample'],[rgb(.65,.1,.6)]);
  const pdfPath=join(root,'目录素材.pdf');
  writeFileSync(pdfPath,genericPdf,{mode:0o644});
  await button('添加素材','.media-directory');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await nativeInput('.media-directory','添加 PDF 文件',pdfPath);
  await ready('return !document.querySelector(arguments[0])',menuOpen);
  await ready('return [...document.querySelectorAll(".media-directory li strong")].some(node=>node.textContent==="目录素材.pdf")');
  const directoryRow=await exec(`const row=[...document.querySelectorAll('.media-directory li')].find(e=>e.querySelector('strong')?.textContent==='目录素材.pdf');
    row.dataset.testDirectoryPdf='yes';return '.media-directory li[data-test-directory-pdf]';`);
  assert.equal(await exec('return document.querySelector(arguments[0]+" .media-use").textContent',directoryRow),'未引用');
  await fileName(zh,'新版中文简历.pdf');
  await fileName(en,'Resume revised.pdf');
  await click(directoryRow+' button[aria-haspopup=dialog]');
  await renderedPage(1,0);
  await downloadBytes(dialog,'目录素材.pdf',genericPdf);
  await native.escape();
  const originalUsage=await exec('return document.querySelector(".media-directory h2").parentElement.querySelector("p").textContent');
  await assign(zh,'目录素材.pdf');
  await fileName(zh,'目录素材.pdf');
  await fileName(en,'Resume revised.pdf');
  await assign(en,'目录素材.pdf');
  await fileName(en,'目录素材.pdf');
  assert.equal(await exec('return document.querySelector(arguments[0]+" .media-use").textContent',directoryRow),'中文简历 PDF · 英文简历 PDF');
  assert.equal(await exec('return document.querySelector(".media-directory h2").parentElement.querySelector("p").textContent'),originalUsage);
  await assign(zh,'新版中文简历.pdf');
  await assign(en,'Resume revised.pdf');
  await fileName(zh,'新版中文简历.pdf');
  await fileName(en,'Resume revised.pdf');
  await attach('添加图片',fixtureWebp,'项目素材.webp','image/webp');
  await count(10);
  await siteText();
  await fileName(siteRows+' '+zh,'新版中文简历.pdf');
  await fileName(siteRows+' '+en,'Resume revised.pdf');
  const cleanRows=await exec(`const group=document.querySelector(arguments[0]);
    return [...group.querySelectorAll('.media-slot')].every(row=>{
      const actions=row.querySelector('.media-slot-actions');
      return !row.querySelector('.media-format')&&[...actions.children].length===3&&
        Math.abs(actions.getBoundingClientRect().right-row.getBoundingClientRect().right)<2;
    });`,siteRows);
  assert.equal(cleanRows,true);
  assert.equal(await exec('return document.querySelector(arguments[0]+" .media-slot + .media-slot")&&getComputedStyle(document.querySelector(arguments[0]+" .media-slot + .media-slot")).borderTopWidth',siteRows),'1px');
  await screenshot('site-text-bilingual-pdfs');
  await button('English','.ui-locale-switch');
  await ready('return document.querySelectorAll(arguments[0]+" .media-slot[aria-label$=PDF]").length===2&&!document.querySelector(arguments[0]+" .media-format")',siteRows);
  if(kind==='chrome'){
    await native.viewport({width:390,height:844});
    assert.equal(await exec('return document.documentElement.scrollWidth<=innerWidth'),true);
    await screenshot('site-text-mobile-en');
    await native.viewport({width:1440,height:940});
  }
  await button('中文','.ui-locale-switch');
  await nav('/dashboard/files');
  await ready('return getComputedStyle(document.querySelector(".media-resumes .media-slot")).borderBottomWidth==="0px"');
  await screenshot('media-center-and-bilingual-pdfs');
  await nav('/dashboard/editor#profile');
  await ready('return location.pathname==="/dashboard/editor"&&!!document.querySelector(".editor-preview img.private-asset-image")');
  await screenshot('portrait-editor');
  await click('.dashboard-header .dashboard-preview-button');
  await ready('return [...document.querySelectorAll("dialog[open] img.private-asset-image")].some(i=>i.complete&&i.naturalWidth===384&&i.naturalHeight===640)');
  const fullPortrait='.site-preview-dialog[open] .public-portrait';
  const portfolio=(root)=>ready(`const actions=document.querySelector(arguments[0]+' .public-actions');
    const download=actions?.querySelector('button.public-action'),other=actions?.querySelector('.public-action:not(button)');
    if(!download||!other)return false;
    const a=getComputedStyle(download),b=getComputedStyle(other);
    return a.borderTopWidth==='1px'&&a.paddingInlineStart===b.paddingInlineStart&&a.fontSize===b.fontSize&&download.querySelectorAll('svg').length===2;`,root);
  await portfolio('.editor-preview');
  await portfolio('.site-preview-dialog[open]');
  async function portfolioDownload(name,bytes){
    const actions='.site-preview-dialog[open] .public-actions';
    const label=await exec('return document.querySelector(arguments[0]+" button.public-action").textContent.trim()',actions);
    await downloadBytes(actions,name,bytes,label);
  }
  await portfolioDownload('新版中文简历.pdf',pdfZh);
  await previewPortrait(fullPortrait,true);
  await screenshot('jpeg-full-preview');
  await chooseValue('dialog[open] select[aria-label="设备"]','mobile');
  await chooseValue('dialog[open] select[aria-label="内容语言"]','en');
  await ready('return document.querySelector(".site-preview-dialog[open] .public-preview")?.lang==="en"');
  await previewPortrait(fullPortrait,true);
  await portfolio('.site-preview-dialog[open]');
  await portfolioDownload('Resume revised.pdf',pdfEn);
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
    await portfolio('.site-preview-dialog[open]');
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
  await exec('document.querySelector(arguments[0]).scrollIntoView({block:"center"})',projectSelector+' .media-menu-trigger');
  await native.pointerClick(projectSelector+' .media-menu-trigger');
  const device=projectSelector+' .media-action-panel > button:first-of-type';
  const projectPng=join(root,'设备选图.png');
  writeFileSync(projectPng,fixtureReplacementPng);
  // Safari WebDriver requires the selected synthetic fixture to be world-readable.
  chmodSync(projectPng,0o644);
  await ready('return !!document.querySelector(arguments[0]+" .media-action-panel:popover-open[data-positioned]")',projectSelector);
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
  await count(11);
  await ready(`return [...document.querySelectorAll('.media-directory > .media-file-list > li')].some(row=>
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
  const imageView=await exec('return document.querySelector(".media-directory li button[aria-haspopup=dialog]")?.getAttribute("aria-label")');
  await click('.media-directory button[aria-label='+JSON.stringify(imageView)+']');
  await ready('return !!document.querySelector(".local-image-dialog[open] img")');
  await native.escape();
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
  await count(11);

  await ready('return !document.querySelector(".media-section[aria-labelledby=media-projects] > header > button")');
  const blobUrl=await exec('return document.querySelector(arguments[0]+" img").src',portrait);
  await clear();
  await exec('void fetch(arguments[0]).then(()=>window.s49Revoked=false,()=>window.s49Revoked=true)',blobUrl);
  await ready('return window.s49Revoked===true');
  assert.equal(headCount(),1);

  await checkMenu('.media-directory-actions > .media-action-menu:first-child > .media-menu-trigger','hotfix05-add-menu');
  await checkMenu('.media-directory .media-menu-link','hotfix05-local-management');
  const filterTrigger='.media-directory button[aria-label^="筛选文件类型"]';
  await checkMenu(filterTrigger,'hotfix05-filter-menu');
  await native.pointerClick(filterTrigger);
  await ready('return !!document.querySelector(".media-action-panel:popover-open[data-positioned]")');
  await native.clickAt(4,120);
  await ready('return !document.querySelector(":popover-open")');
  const licenses=await exec(`window.s49Licenses=null;
    fetch(document.querySelector('.media-licenses a').href).then(r=>r.text()).then(text=>{
      window.s49Licenses=['LGPL-3.0-or-later','relinking instructions','Corresponding library source'].every(term=>text.includes(term));
    });return true;`);
  assert.equal(licenses,true);
  await ready('return window.s49Licenses===true');
  const synthetic=process.env.S49_SYNTHETIC_JPEG;
  let nativeJpegMime;
  if(synthetic){
    await exec(`document.querySelector('section[data-media-slot=avatar] input').addEventListener('change',e=>{window.s49JpegType=e.target.files?.[0]?.type},{once:true})`);
    await nativeInput(portrait,'选择头像',synthetic);
    await image('synthetic-icc.jpeg',768,576,portrait);
    nativeJpegMime=await exec('return window.s49JpegType');
    assert.equal(nativeJpegMime,'image/jpeg');
    await screenshot('hotfix05-native-icc-jpeg');
    await confirmDelete('synthetic-icc.jpeg',{uses:['头像']});
    await count(0);
  }
  await attach('选择头像',fixturePng,'头像入口.png','image/png');
  await count(1);
  await attach('添加图片',fixtureWebp,'共享素材.webp','image/webp');
  await count(2);
  const originalLocalUrl=await exec(`return document.querySelector(arguments[0]+' img').src`,portrait);
  const pdfShared=Buffer.from(await fixturePdf());
  await attach('添加 PDF 文件',pdfShared,'双语共用.pdf','application/pdf');
  await count(3);
  await attach('更换头像',fixturePng,'失败.jpg','image/jpeg');
  await status('不一致');
  await image('头像入口.png',96,96,portrait);
  await ready('return document.querySelectorAll(arguments[0]).length===1',failures);
  await screenshot('hotfix05-directory-with-failure');
  const quota=()=>exec(`return document.querySelector('.media-directory h2').nextElementSibling.textContent`);
  const beforeReuse=await quota();
  await native.pointerClick(portrait+' .media-library-trigger');
  await ready('return document.querySelector(".media-library-dialog[open] .media-library-item img")?.complete');
  const available=await exec(`return [...document.querySelectorAll('.media-library-item')].map(row=>[row.querySelector('strong').textContent,row.getAttribute('aria-pressed')])`);
  assert.deepEqual(available,[['头像入口.png','true'],['共享素材.webp','false']]);
  assert.equal(await exec('return document.activeElement.matches(".media-library-item[aria-pressed=true]")'),true);
  await native.arrowDown();
  await ready('return document.activeElement.matches(".media-library-item[aria-pressed=false]")');
  await screenshot('hotfix05-image-library');
  await native.escape();
  await ready('return document.activeElement.matches(arguments[0]+" .media-library-trigger")',portrait);
  await assign(portrait,'共享素材.webp');
  await image('共享素材.webp',72,48,portrait);
  await assign(zh,'双语共用.pdf');
  await assign(en,'双语共用.pdf');
  await checkMenu(zh+' .media-menu-trigger','hotfix05-pdf-menu-chinese',.25);
  await checkMenu(en+' .media-menu-trigger','hotfix05-pdf-menu-english',.7);
  await native.viewport({width:390,height:844});
  assert.equal(await exec('return document.documentElement.scrollWidth<=innerWidth'),true);
  await checkMenu('.media-directory-actions > .media-action-menu:first-child > .media-menu-trigger','hotfix05-narrow-menu',.8);
  await native.viewport({width:1440,height:940});
  assert.equal(await quota(),beforeReuse);
  await confirmDelete('双语共用.pdf',{uses:['中文简历 PDF','英文简历 PDF'],cancel:true});
  await confirmDelete('双语共用.pdf',{uses:['中文简历 PDF','英文简历 PDF']});
  await confirmDelete('头像入口.png');
  await exec('void fetch(arguments[0]).then(()=>window.s49HotfixRevoked=false,()=>window.s49HotfixRevoked=true)',originalLocalUrl);
  await ready('return window.s49HotfixRevoked===true');
  await count(1);
  await attach('重新选择',fixturePng,'替换成功.png','image/png');
  await image('替换成功.png',96,96,portrait);
  await ready('return !document.querySelector(".media-failures")');
  await attach('更换头像',fixturePng,'删记录.jpg','image/jpeg');
  await status('不一致');
  await exec(`const input=document.querySelector('.media-failures input[type=file]');
    input.dispatchEvent(new Event('cancel',{bubbles:true}));`);
  assert.equal(await exec('return document.querySelectorAll(arguments[0]).length',failures),1);
  await confirmDelete('删记录.jpg',{failed:true});
  await nav('/dashboard/editor#projects');
  const previous=await exec('return [...document.querySelectorAll(".editor-records .record-list > li")].map(row=>row.dataset.entryId)');
  await click(add);
  await ready('return [...document.querySelectorAll(".editor-records .record-list > li")].some(row=>!arguments[0].includes(row.dataset.entryId))',previous);
  const sharedId=await exec('return [...document.querySelectorAll(".editor-records .record-list > li")].find(row=>!arguments[0].includes(row.dataset.entryId)).dataset.entryId',previous);
  const sharedRow='[data-entry-id="'+sharedId+'"]',sharedSlot=sharedRow+' .media-slot';
  await ready('return !!document.querySelector(arguments[0]+" [data-edit-field=title][data-edit-locale=zh]")',sharedRow);
  await fill(sharedRow+' [data-edit-field="title"][data-edit-locale="zh"]','共用项目');
  await checkMenu(sharedSlot+' .media-menu-trigger','hotfix05-project-menu');
  await assign(sharedSlot,'替换成功.png');
  await image('替换成功.png',96,96,sharedSlot);
  await nav('/dashboard/files');
  await confirmDelete('替换成功.png',{uses:['头像','共用项目']});
  await count(1);
  await confirmDelete('共享素材.webp');
  await count(0);
  await nav('/dashboard/editor#projects');
  await click('[data-entry-id="'+sharedId+'"] .record-delete');
  await button('确认删除');
  await nav('/dashboard/files');

  const heic=readFileSync(new URL('../fixtures/heif/s49-apple-p3-rotate.heic',import.meta.url));
  const heif=readFileSync(new URL('../fixtures/heif/s49-apple-p3-landscape.heic',import.meta.url));
  const nativeDecode=await exec(`window.s49NativeHeif=null;
    const bytes=Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0));
    const url=URL.createObjectURL(new Blob([bytes],{type:'image/heic'}));
    const image=new Image();
    image.src=url;
    image.decode().then(()=>{window.s49NativeHeif=[image.naturalWidth,image.naturalHeight];},
      ()=>{window.s49NativeHeif=false;}).finally(()=>URL.revokeObjectURL(url));
    return true;`,heic.toString('base64'));
  assert.equal(nativeDecode,true);
  await ready('return window.s49NativeHeif!==null');
  const nativeHeif=await exec('return window.s49NativeHeif');
  const portraitPath=join(root,'苹果方向.HEIC'),libraryPath=join(root,'苹果素材.HEIF');
  writeFileSync(portraitPath,heic,{mode:0o644});
  writeFileSync(libraryPath,heif,{mode:0o644});
  await nativeInput(portrait,'选择头像',portraitPath);
  await image('苹果方向.HEIC',512,768,portrait);
  await count(1);
  assert.equal(await exec(`const img=document.querySelector(arguments[0]+' img'), canvas=document.createElement('canvas');
    canvas.width=512;canvas.height=768;const g=canvas.getContext('2d');g.drawImage(img,0,0);
    const blue=g.getImageData(30,30,1,1).data,red=g.getImageData(480,30,1,1).data;
    return blue[2]>155&&blue[0]<95&&red[0]>175&&red[2]<95;`,portrait),true);
  await screenshot('heic-portrait');
  await attach('更换头像',heic.subarray(0,-6),'损坏 HEIF.HEIC','image/heic');
  await status('文件无法使用');
  await attach('更换头像',heic,'类型不符.HEIC','image/png');
  await status('不一致');
  const unsupported=Buffer.from(heic);unsupported.write('msf1',8);
  await attach('更换头像',unsupported,'序列.HEIF','image/heif');
  await status('变体');
  await generatedFile('更换头像','(n)=>new File([new Uint8Array(n)],"超限.HEIC",{type:"image/heic"})',imageLimit+1);
  await status('大小上限');
  await image('苹果方向.HEIC',512,768,portrait);
  await count(1);
  await button('添加素材','.media-directory');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await nativeInput('.media-directory','添加图片',libraryPath);
  await count(2);
  await image('苹果方向.HEIC',512,768,portrait);
  await ready(`return [...document.querySelectorAll('.media-directory > .media-file-list > li')].some(row=>
    row.querySelector('strong')?.textContent==='苹果素材.HEIF'&&row.querySelector('.media-use')?.textContent==='未引用');`);
  const heicButton='.media-file-list button[aria-label="查看图片 苹果方向.HEIC"]';
  await click(heicButton);
  const imageDialog='.local-image-dialog[open]', imagePane=imageDialog+' .local-image-pane';
  await image('苹果方向.HEIC',800,1200,imageDialog);
  assert.equal(await exec('return !!document.querySelector(".media-inspection")'),false);
  await zoomGesture(imagePane);
  await button('100%',imageDialog);
  await ready('return document.querySelector("dialog[open] output").textContent==="100%"');
  await click(imageDialog+' button[aria-label="放大"]');
  await click(imageDialog+' button[aria-label="放大"]');
  await ready('const p=document.querySelector(arguments[0]);return p.scrollWidth>p.clientWidth&&p.scrollHeight>p.clientHeight;',imagePane);
  await exec('const p=document.querySelector(arguments[0]);p.scrollLeft=p.scrollTop=0;',imagePane);
  await native.drag(imagePane,-90,-110);
  await ready('const p=document.querySelector(arguments[0]);return p.scrollLeft>50&&p.scrollTop>70;',imagePane);
  await screenshot('heic-image-viewer');
  await downloadBytes(imageDialog,'苹果方向.HEIC',heic);
  const openedImage=await exec('return document.querySelector(arguments[0]+" img").src',imageDialog);
  await native.escape();
  await ready('return !document.querySelector(arguments[0])',imageDialog);
  assert.equal(await exec('return document.activeElement?.getAttribute("aria-label")'),'查看图片 苹果方向.HEIC');
  await exec(`void fetch(arguments[0]).then(()=>window.s49ImageReleased=false,()=>window.s49ImageReleased=true);`,openedImage);
  await ready('return window.s49ImageReleased===true');
  await nav('/dashboard/editor#projects');
  const remaining='[data-entry-id="'+other+'"]';
  await ready('return !!document.querySelector(arguments[0]+" .record-title")',remaining);
  await click(remaining+' .record-title');
  const otherSlot=remaining+' .media-slot';
  await ready('return !!document.querySelector(arguments[0]+" .media-menu-trigger")',otherSlot);
  await click(otherSlot+' .media-menu-trigger');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await nativeInput(otherSlot,'从设备选择',libraryPath);
  await image('苹果素材.HEIF',768,512,otherSlot);
  await click(otherSlot+' .media-menu-trigger');
  await ready('return !!document.querySelector(arguments[0])',menuOpen);
  await button('查看图片',otherSlot);
  await image('苹果素材.HEIF',1200,800,imageDialog);
  await screenshot('heif-project-viewer');
  await native.escape();
  assert.equal(await exec('return document.activeElement?.classList.contains("media-menu-trigger")'),true);
  await nav('/dashboard/files');
  await count(3);
  const mixedPdf=await PDFDocument.create();
  for(const height of [160,740,220])mixedPdf.addPage([400,height]).node.delete(PDFName.of('Annots'));
  await attachPdf(zh,'选择文件',await mixedPdf.save({useObjectStreams:false}),'混合页高.pdf');
  await fileName(zh,'混合页高.pdf');
  await startView(zh);
  await ready('return document.querySelector(".local-pdf-toolbar select")?.disabled===false');
  await chooseValue(dialog+' select','100');
  await ready('return document.querySelector(".local-pdf-toolbar output").textContent==="100%"');
  await button('下一页',dialog);
  await ready('return document.querySelector(".local-pdf-page").textContent==="2 / 3"');
  await button('上一页',dialog);
  await ready('return document.querySelector(".local-pdf-page").textContent==="1 / 3"');
  await ready(`const pane=document.querySelector('.local-pdf-pane').getBoundingClientRect(),
    first=document.querySelector('[data-viewer-page="1"]').getBoundingClientRect(),
    second=document.querySelector('[data-viewer-page="2"]').getBoundingClientRect();
    return first.top>=pane.top&&Math.min(second.bottom,pane.bottom)-second.top>first.height;`);
  await button('下一页',dialog);
  await ready('return document.querySelector(".local-pdf-page").textContent==="2 / 3"');
  await native.escape();
  const smallPdf=await PDFDocument.create();
  for(let n=1;n<=6;n++){
    const sheet=smallPdf.addPage([400,160]);
    sheet.drawText('Visible page '+n,{x:14,y:140,size:12});
    sheet.drawRectangle({x:150,y:48,width:100,height:64,color:rgb(.8,.1,.05)});
    sheet.node.delete(PDFName.of('Annots'));
  }
  await attachPdf(zh,'替换文件',await smallPdf.save({useObjectStreams:false}),'同屏六页.pdf');
  await fileName(zh,'同屏六页.pdf');
  await startView(zh);
  await ready('return document.querySelector(".local-pdf-toolbar select")?.disabled===false');
  await chooseValue(dialog+' select','50');
  await ready(`const canvases=[...document.querySelectorAll('.local-pdf-sheet canvas')];
    return canvases.length===6&&canvases.every(canvas=>{
      if(canvas.hidden||canvas.width*canvas.height>2000000)return false;
      const pixel=canvas.getContext('2d').getImageData(canvas.width>>1,canvas.height>>1,1,1).data;
      return pixel[0]>170&&pixel[1]<90;
    })&&canvases.reduce((pixels,c)=>pixels+c.width*c.height,0)<=12000000;`);
  await screenshot('pdf-six-visible-pages');
  await native.escape();
  const longPdf=await samplePdf(Array.from({length:20},(_,i)=>'Synthetic page '+(i+1)),
    Array.from({length:20},(_,i)=>i%2?rgb(.8,.1,.1):rgb(.1,.1,.8)));
  await attachPdf(zh,'替换文件',longPdf,'20 页连续阅读.pdf');
  await fileName(zh,'20 页连续阅读.pdf');
  await startView(zh);
  await renderedPage(1,2);
  assert.equal(await exec('return document.querySelectorAll(".local-pdf-sheet").length'),20);
  const bounded=()=>exec(`const canvases=[...document.querySelectorAll('.local-pdf-sheet canvas')];
    return canvases.length<=3&&canvases.every(c=>c.width*c.height<=4000000)&&
      canvases.reduce((pixels,c)=>pixels+c.width*c.height,0)<=12000000;`);
  assert.equal(await bounded(),true);
  await exec(`const pane=document.querySelector('dialog[open] .local-pdf-pane'), page=document.querySelector('[data-viewer-page="20"]');
    pane.scrollTop+=page.getBoundingClientRect().top-pane.getBoundingClientRect().top-14;`);
  await ready('return document.querySelector(".local-pdf-page").textContent==="20 / 20"');
  await renderedPage(20,0);
  assert.equal(await bounded(),true);
  assert.equal(await exec(`return !!document.querySelector('.local-pdf-sheet[data-viewer-page="1"] canvas')`),false);
  await screenshot('pdf-continuous-page-20');
  await native.escape();
  await clear();

  for(let i=0;i<5;i++){
    const label=i<2?'选择文件':'替换文件';
    await generatedFile(label,exactPdf,sizedPdfParts(pdfLimit),'边界测试 '+i+'.pdf');
    await count(i+1);
  }
  await ready(`return document.querySelector('.media-directory').textContent.includes('100 MiB / 100 MiB');`);
  await generatedFile('替换文件',exactPdf,sizedPdfParts(pdfLimit+1),'超限.pdf');
  await status('大小上限');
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
        for(let wait=0;document.querySelectorAll('.media-directory > .media-file-list > li').length<i+1;wait++){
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

  if(!await exec('return !!document.querySelector(".media-action-panel:popover-open")'))await menu();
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
    formats:['PNG','JPEG','WebP','HEIC','HEIF','PDF'],exifOrientation:true,nativeHeif,
    heifWasm:true,heifRotated:true,heifInvalidRejected:true,heifViewerFullResolution:true,imagePan:true,
    genericPdf:true,siteTextFiles:true,popoverDismiss:true,pdfMaxCanvasPixels:4000000,pdfTotalCanvasPixels:12000000,
    pdfVirtualizedPages:20,pdfMixedPageNavigation:true,pdfAllVisiblePages:true,
    zoomInput:kind==='chrome'?'CDP mouse wheel with Control':'Safari GestureEvent path with simulated events',
    hotfix05:{nativeJpegMime,realMenuGeometry,imageReuse:true,confirmedDelete:true,failedAdditionRetry:true,cancelNoMetadata:true},
    physicalTrackpadPinch:'NOT_RUN',accountSwitch:true,refresh:true,passed:true};
  if(evidence)writeFileSync(join(evidence,kind+'-experience.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(result));
}catch(error){
  if(evidence)writeFileSync(join(evidence,kind+'-failure.json'),JSON.stringify({
    message:error.message,requests:network.map(({path,method})=>({path,method})),
    location:await browser?.exec(`return {path:location.pathname,hash:location.hash,
      notice:document.querySelector('.media-feedback')?.textContent,
      pdf:document.querySelector('.local-pdf-dialog')?.textContent,
      pdfGeometry:(()=>{const p=document.querySelector('.local-pdf-pane');return p&&{
        top:p.scrollTop,viewport:p.clientHeight,total:p.scrollHeight,focus:document.activeElement?.className,
        pages:[...p.querySelectorAll('[data-viewer-page]')].map(n=>[n.dataset.viewerPage,n.getBoundingClientRect().top-p.getBoundingClientRect().top,n.getBoundingClientRect().height])
      };})(),
      canvas:(()=>{const c=document.querySelector('.local-pdf-dialog canvas');return c?[c.hidden,c.width,c.height,c.width&&c.height?[...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data]:[]]:null;})(),
      workers:window.s49Renderers?.map(x=>({stopped:x.stopped})),
      heading:document.querySelector('.editor-heading h1')?.textContent,
      openMenu:(()=>{const m=document.querySelector('.media-action-panel:popover-open');if(!m)return null;
        const r=m.getBoundingClientRect();return {name:m.getAttribute('aria-label'),box:[r.top,r.left,r.width,r.height],viewport:[innerWidth,innerHeight]};})()};`).catch(()=>undefined),
  },null,2)+'\n',{mode:0o600});
  throw error;
}finally{
  releaseHead();
  try{await browser?.close();}finally{
    try{if(worker)assert.equal(await worker.close(),true);}finally{rmSync(root,{recursive:true,force:true});}
  }
}
