import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {poster} from './check-image.mjs';
const {chromium}=await import(process.env.S5_PLAYWRIGHT_MODULE);

test('a deferred cover cannot push a selected case below the frame, edits retain user scroll',async t=>{
 const out=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
   import {createRoot} from 'react-dom/client';
   import {SectionPreview} from './app/dashboard/recruitment/company/section-preview';
   const root=createRoot(document.querySelector('main'));
   window.preview=(html,settled)=>root.render(<SectionPreview title="Preview" html={html} target="case" settled={settled}/>);
 `},bundle:true,platform:'browser',write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('**/*',r=>r.abort());
 await page.setContent('<style>.ecv-preview-scroll{height:280px;overflow:auto;position:relative;overflow-anchor:none}.ecv-layout-probe{position:absolute;inset:0;visibility:hidden;overflow:hidden}iframe{width:100%;border:0}</style><main></main>');
 await page.addScriptTag({content:out.outputFiles[0].text});
 const src='data:image/png;base64,'+(await poster(220,580)).toString('base64');
 const doc=(picture,copy='Case')=>'<style>body{margin:0}header{height:400px}img{display:block;width:380px}section{height:800px}</style><header>Top</header>'+picture+'<section id="case">'+copy+'</section>';
 const render=async (html,settled)=>page.evaluate(([value,ready])=>window.preview(value,ready),[html,settled]);
 await render(doc(''),false);
 await page.frameLocator('iframe').locator('#case').waitFor();
 const image='<img src="'+src+'">';
 await render(doc(image),true);
 const frame=page.frameLocator('iframe');
 await frame.locator('img').evaluate(el=>el.decode());
 await page.waitForFunction(()=>document.querySelector('.ecv-preview-scroll').scrollTop>1200,null,{timeout:3000});
 const top=await frame.locator('#case').boundingBox();
 assert.ok(top&&top.y>=0&&top.y<100);
 const scroll=page.locator('.ecv-preview-scroll');
 await scroll.evaluate(e=>e.scrollTop=130);
 await render(doc(image,'Updated'),true);
 await frame.getByText('Updated').waitFor();
 assert.equal(await scroll.evaluate(e=>e.scrollTop),130);
});

test('private company contact and hiring anchors follow rendered sections before publication consent',async t=>{
 const out=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
   import {createRoot} from 'react-dom/client';
   import {CompanyEditor} from './app/dashboard/recruitment/company';
   import {UiLocaleProvider} from './app/_components/ui-locale';
   import {emptyCompany} from './lib/company/model';
   const root=createRoot(document.querySelector('main'));
   const draft=emptyCompany();
   draft.zh.name='试验品牌';draft.zh.contact='虚构联络处';
   window.fetch=async()=>Response.json({version:1,draft,allowed:true,assets:[],grants:{},history:[]});
   root.render(<UiLocaleProvider pageTitle="dashboard" initialLocale="zh"><CompanyEditor scope="local" org="local" writable initialPanel="contact" workspaceNavigation/></UiLocaleProvider>);
 `},bundle:true,platform:'browser',write:false,jsx:'automatic',outdir:'local',
 define:{'process.env.NODE_ENV':'"production"'},
 plugins:[{name:'synthetic-path',setup(b){
  b.onResolve({filter:/^vinext\/shims\/navigation$/},()=>({path:'here',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function usePathname(){return location.pathname;}'}));
 }}]});
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('**/*',r=>r.abort());
 await page.route('https://editor.example.invalid/',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
 await page.goto('https://editor.example.invalid/');
 const errors=[];page.on('pageerror',e=>errors.push(e.name));
 await page.addScriptTag({content:out.outputFiles.find(v=>v.path.endsWith('.js')).text});
 const box=page.locator('.ecv-preview-scroll');
 await box.waitFor({state:'attached',timeout:4000});
 assert.equal(await box.getAttribute('data-anchor'),'contact');
 await page.locator('[data-field=join] textarea[lang=zh-CN]').fill('了解开放岗位');
 await page.locator('[data-field=contact] textarea[lang=zh-CN]').fill('');
 assert.equal(await box.getAttribute('data-anchor'),'join');
 assert.deepEqual(errors,[]);
});
