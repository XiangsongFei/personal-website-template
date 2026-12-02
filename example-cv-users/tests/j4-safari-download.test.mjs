import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {observeJ4SafariDownload} from '../scripts/j4/safari-download.mjs';

test('J4 system download observation independently checks bytes and rejects or cleans a mismatched test file',async()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-j4-disk-unit-'));
  const name='download-fixture.pdf';
  const bytes=Buffer.from('synthetic file for observer tests');
  const witness={name,size:bytes.length,expected:sha256(bytes),lapse:200};
  try{
    writeFileSync(join(root,name),bytes,{flag:'wx'});
    assert.deepEqual(await observeJ4SafariDownload(root,witness),
      {name,size:bytes.length,sha256:witness.expected,method:'native-Safari-system-file'});
    assert.deepEqual(readdirSync(root),[]);
    writeFileSync(join(root,name),Buffer.alloc(bytes.length),{flag:'wx'});
    await assert.rejects(observeJ4SafariDownload(root,witness),/J4_SAFARI_SYSTEM_SHA/);
    assert.deepEqual(readdirSync(root),[]);
    await assert.rejects(observeJ4SafariDownload(root,{...witness,name:'../'+name}),/J4_SAFARI_DOWNLOAD_NAME/);
  }finally{rmSync(root,{recursive:true});}
});
