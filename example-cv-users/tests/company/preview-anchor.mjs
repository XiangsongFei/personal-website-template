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
