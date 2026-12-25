import test from 'node:test';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const load=p=>import(pathToFileURL(process.cwd()+'/'+p));
const {generalFixture,editor,button}=await load('tests/fixtures/s5-general.mjs');
const {fill,names}=await load('tests/browser/s5-general.mjs');
const {defaultPreviewAppearance}=await load('lib/editor/preview-appearance.ts');
const {savedPreviewPath}=await load('lib/editor/saved-preview.ts');
const {introductionPath}=await load('lib/editor/introduction-dto.ts');
const {previewSections}=await load('lib/editor/site-text.ts');
const {writeFileSync}=await import('node:fs');
const D=process.env.S5_LAYOUT_OUTPUT,log=[];
assert.ok(D,'Set S5_LAYOUT_OUTPUT to an existing output directory with screens, performance and recordings');
test('private full résumé viewport and refresh matrix',{timeout:220000},async t=>{
 const f=await generalFixture(t); const a=await f.login('a');
 await fill(a);assert.equal(previewSections.experience[0],'工作经历');
 const p=await a.c.newPage();
 await p.goto(editor+'?preview=saved');
 const dialog=p.locator('dialog.site-preview-dialog[open]'),canvas=dialog.locator('.public-preview');
 await canvas.locator('h1').waitFor();
 const input=dialog.getByLabel('宽度',{exact:true});
 const lang=dialog.getByRole('combobox',{name:'内容语言'});
 const move=async width=>{
   await p.setViewportSize({width,height:width<=430?844:width<=1024?1024:960});
   await input.fill(String(width));await input.press('Enter');
   await p.waitForFunction(width=>document.querySelector('dialog[open] .site-preview-viewport-shell')?.clientWidth===width,width);
   await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 };
 const measure=async(width,language)=>{
  const data=await canvas.evaluate(node=>{
   const rect=e=>e.getBoundingClientRect();
   const visible=e=>e.offsetWidth>0&&e.offsetHeight>0;
   const nav=[...node.querySelectorAll('nav button')].filter(visible);
   const collisions=nav.filter((e,i)=>nav.slice(i+1).some(other=>{
     const a=rect(e),b=rect(other);
     return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
   }));
   const headings=[...node.querySelectorAll('h1,h2,h3')].filter(visible);
   const all=[...node.querySelectorAll('[data-site-section]')].filter(visible);
   const overflowing=headings.filter(el=>el.scrollWidth>el.clientWidth+2||el.scrollHeight>el.clientHeight+2);
   const rgb=s=>s.match(/[\d.]+/g).slice(0,3).map(Number);
   function lum(x){const q=rgb(x).map(v=>v<=10?v/3294.6:((v/255+.055)/1.055)**2.4);return q[0]*.2126+q[1]*.7152+q[2]*.0722;}
   const foreground=getComputedStyle(node.querySelector('h1')).color,background=getComputedStyle(node).backgroundColor;
   const contrast=(Math.max(lum(foreground),lum(background))+.05)/(Math.min(lum(foreground),lum(background))+.05);
   return {docOverflow:document.documentElement.scrollWidth-innerWidth,canvasOverflow:node.scrollWidth-node.clientWidth,
    overflowDetail:overflowing.map(el=>[el.nodeName,el.className,el.innerText.slice(0,24),el.scrollWidth,el.clientWidth,el.scrollHeight,el.clientHeight,getComputedStyle(el).overflow]),titleOverflow:overflowing.length,overlap:collisions.length,buttons:nav.length,sections:all.length,scrollHeight:node.scrollHeight,
    headingSize:parseFloat(getComputedStyle(headings[0]).fontSize),contrast,foreground,background,
    downloads:node.querySelectorAll('a[download],iframe').length,layout:node.dataset.siteLayout};
  });
  log.push({width,language,...data});
  console.log('VIEW',JSON.stringify(log.at(-1)));
  assert.ok(data.docOverflow<=1&&data.canvasOverflow<=1&&data.titleOverflow===0&&data.overlap===0);
  assert.ok(data.buttons>=7&&data.sections>=7&&data.scrollHeight>844&&data.headingSize>=18&&data.contrast>=4.5);
  assert.equal(data.downloads,0);
  if([320,390,768,1440,1920].includes(width))await dialog.screenshot({path:join(D,'screens','private-'+width+'-'+language+'.png')});
 };
 for(const width of [320,360,390,430,768,1024,1280,1440,1920]){
  await move(width);
  for(const language of ['zh','en']){
    await lang.selectOption(language);
    await canvas.getByRole('heading',{name:names.a[language==='zh'?0:1],exact:true}).waitFor();
    await measure(width,language);
    const anchor=canvas.locator('[data-preview-nav=projects]');
    await anchor.focus();await anchor.press('Enter');
    await p.waitForFunction(()=>document.querySelector('dialog[open] .public-preview')?.scrollTop>10);
    await canvas.locator('[data-preview-nav=profile]').click();
  }
 }
 writeFileSync(join(D,'performance/layout.json'),JSON.stringify(log,null,2));
 await move(1440);await p.bringToFront();
 await p.screencast.start({path:join(D,'recordings/private.webm'),size:{width:1440,height:960}});
 try{
  for(const language of ['zh','en']){
   await lang.selectOption(language);
   for(const key of ['profile','education','experience','projects','skills','awards']){
    await canvas.locator('[data-preview-nav='+key+']').click();await p.waitForTimeout(740);
   }
  }
 }finally{await p.screencast.stop();}
 await lang.selectOption('zh');
 await a.p.bringToFront();await a.p.goto(editor+'#introduction');
 const intro=a.p.locator('.editor-introduction textarea[data-edit-locale=zh]');
 const replacement='沿河公园夜间导览，第二版。';
 await intro.fill(replacement);assert.ok(!(await canvas.innerText()).includes(replacement));
 const refresh=p.waitForResponse(r=>r.url().endsWith(savedPreviewPath)&&r.request().method()==='GET');
 const start=performance.now();
 const [saved]=await Promise.all([a.p.waitForResponse(r=>r.url().endsWith(introductionPath)&&r.request().method()==='POST'),a.p.locator('.editor-save').click()]);
 assert.equal(saved.status(),200);const ack=performance.now();
 assert.equal((await refresh).status(),200);
 await canvas.getByText(replacement,{exact:true}).first().waitFor();
 console.log('REFRESH',Math.round(performance.now()-start),Math.round(performance.now()-ack));
 await p.close();
 const b=await f.login('b',390);await fill(b,false);
 await b.api('/api/appearance',{siteId:b.target,requestId:crypto.randomUUID(),appearance:{...defaultPreviewAppearance,hidden:['projects']},expectedRevision:0});
 await b.p.goto(editor+'?preview=saved');
 const sparse=b.p.locator('dialog[open] .public-preview');
 await sparse.locator('h1').waitFor();
 for(const k of ['education','experience','projects','skills','awards']){
  assert.equal(await sparse.locator('[data-site-section='+k+']:visible').count(),0,k);
  assert.equal(await sparse.locator('[data-preview-nav='+k+']').count(),0,k);
 }
 await f.logout(b);await f.logout(a);
});
