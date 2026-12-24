import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

test('RSC preload manifests only reference emitted static files',()=>{
  for(const dir of ['dist/server','dist/server/ssr']){
    const text=readFileSync(dir+'/__vite_rsc_assets_manifest.js','utf8');
    const urls=new Set(text.match(/\/_next\/static\/[\w./-]+\.(?:js|css)\b/g));
    assert.ok(urls.size>0);
    assert.deepEqual([...urls].filter(url=>!existsSync('dist/client'+url)),[]);
  }
});
