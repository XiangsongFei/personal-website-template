import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
test('visitor artifact remains closed without both explicit read capabilities',async()=>{
 for(const mode of ['empty','wrong','partial','extra']){
   let attempts=0;
   const app=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,cf:false,
    scriptPath:resolve('.runtime/s5-visitor/index.js'),modules:true,compatibilityDate:'2026-08-15',
    compatibilityFlags:['nodejs_compat'],
    bindings:mode==='empty'?{}:{SITE_VISIBILITY:mode==='wrong'?'wrong':'confirmed-snapshots-v1',...(mode==='extra'?{UNEXPECTED:'on'}:{})},
    serviceBindings:mode==='partial'||mode==='empty'?{}:{SITE_READER(){attempts++;throw Error('read not authorized');}},
    outboundService(){attempts++;throw Error('network not authorized');}}));
   try{
     for(const path of ['/','/zh','/en','/?x=1','/dashboard','/api/account/session','/sitemap.xml','/robots.txt']){
       for(const method of ['GET','HEAD','POST']){
         const r=await app.dispatchFetch('https://synthetic-s5.sites.example-cv.com'+path,{method});
         assert.equal(r.status,404);
         assert.equal(r.headers.get('cache-control'),'no-store');
         assert.match(r.headers.get('x-robots-tag'),/noindex/);
         assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
         assert.equal(r.headers.has('set-cookie'),false);
         assert.equal(await r.text(),'');
       }
     }
     assert.equal(attempts,0);
   }finally{await app.dispose();}
 }
});
