// Run with S47_PLAYWRIGHT_MODULE pointing at the local Playwright ESM entry.
// On Linux, DejaVu Sans reproduces the wider fallback when Arial is absent.
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
import test from 'node:test';

const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
const stylesheet=fileURLToPath(new URL('../../app/_components/public-preview.css',import.meta.url));
test('full preview keeps default experience headings intact and wraps long labels',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true});
  await page.setContent(`
    <div class="public-preview" data-full-site="true" data-preview-font="default">
      <section class="public-section public-work public-timeline" data-site-section="experience">
        <h2><span data-preview-ink></span></h2>
        <article>Content</article>
      </section>
    </div>`);
  await page.addStyleTag({path:stylesheet});
  await page.addStyleTag({content:'.public-preview .public-work > h2 { font-family: "DejaVu Sans", sans-serif; }'});
  for(const [lang,label] of [['en','Experience'],['zh-CN','工作经历']]){
    for(const layout of ['desktop','mobile']){
      await page.setViewportSize({width:layout==='desktop'?1280:390,height:800});
      for(const repeats of [1,6]){
        const result=await page.locator('.public-preview').evaluate((pane,{lang,layout,text})=>{
          pane.lang=lang;
          pane.dataset.siteLayout=layout;
          const span=pane.querySelector('h2 span');
          span.textContent=text;
          const range=document.createRange();
          range.selectNodeContents(span);
          const rects=[...range.getClientRects()];
          const article=pane.querySelector('article').getBoundingClientRect();
          const edge=layout==='desktop'?article.left:pane.getBoundingClientRect().right;
          return {lines:new Set(rects.map(rect=>rect.top)).size,
            fits:rects.every(rect=>rect.right<=edge&&(layout==='desktop'||rect.bottom<=article.top))};
        },{lang,layout,text:label.repeat(repeats)});
        const context=[lang,layout,repeats].join(' ');
        assert.ok(result.fits,context);
        if(repeats===1)assert.equal(result.lines,1,context);
        else assert.ok(result.lines>1,context);
      }
    }
  }
});
