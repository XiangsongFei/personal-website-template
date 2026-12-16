// Exercise the browser-only output of npm run build. No external HTTP or account required.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {fixturePdf} from '../fixtures/private-assets.mjs';

const {chromium}=await import(pathToFileURL(process.env.S47_PLAYWRIGHT_MODULE).href);
test('built client opens a local PDF with its own Worker, without a second SSR copy',async t=>{
  const local='https://client.example.invalid';
  const assets=new Set(readdirSync('dist/client',{recursive:true}).map(p=>'/'+p));
  const renderer=[...assets].filter(s=>/\/local-pdf-renderer-[^/]+\.js$/.test(s));
  assert.equal(renderer.length,1);
  assert.ok(!readdirSync('dist/server',{recursive:true}).some(name=>/\/(local-pdf-renderer-|pdf\.worker\.min\.)/.test(name)));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const ctx=await browser.newContext({serviceWorkers:'block'});
  const rejected=[],workers=[];
  await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin===local&&url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>PDF</title>'});
    if(url.origin!==local||!assets.has(url.pathname)){
      rejected.push(url.pathname);
      return route.abort();
    }
    return route.fulfill({contentType:'text/javascript',body:readFileSync('dist/client'+url.pathname)});
  });
  const page=await ctx.newPage();
  page.on('worker',worker=>workers.push(worker.url()));
  await page.goto(local);
  const dimensions=await page.evaluate(async([path,data])=>{
    const {openLocalPdf}=await import(path);
    const reader=await openLocalPdf(new Blob([new Uint8Array(data)],{type:'application/pdf'}),AbortSignal.timeout(10000));
    try{
      const pdf=await reader.document.getPage(1);
      const view=pdf.getViewport({scale:1});
      return [reader.document.numPages,view.width,view.height];
    }finally{reader.close();}
  },[renderer[0],[...await fixturePdf()]]);
  assert.ok(dimensions[0]===1&&dimensions[1]>0&&dimensions[2]>0);
  assert.ok(workers.some(url=>url.startsWith(local+'/_next/static/media/pdf.worker.min.')));
  assert.deepEqual(rejected,[]);
});
