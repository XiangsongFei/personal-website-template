import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {observeJ4SafariDownload,verifySafariDownloadDirectory} from '../scripts/j4/safari-download.mjs';

test('J4 Safari preflight requires an empty private directory with no symlink',()=>{
  const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-j4-download-directory-'));
  try{
    const downloads=join(root,'downloads'),link=join(root,'link'),shared=join(root,'shared');
    mkdirSync(downloads,{mode:0o700});
    verifySafariDownloadDirectory(downloads);
    symlinkSync(downloads,link);
    assert.throws(()=>verifySafariDownloadDirectory(link),/J4_SAFARI_DOWNLOAD_PRIVATE_DIRECTORY/);
    mkdirSync(shared,{mode:0o755});
    assert.throws(()=>verifySafariDownloadDirectory(shared),/J4_SAFARI_DOWNLOAD_PRIVATE_DIRECTORY/);
    writeFileSync(join(downloads,'unrelated.pdf'),'keep this file',{flag:'wx'});
    assert.throws(()=>verifySafariDownloadDirectory(downloads),/J4_SAFARI_DOWNLOAD_DIRECTORY_NOT_EMPTY/);
    assert.deepEqual(readdirSync(downloads),['unrelated.pdf']);
  }finally{rmSync(root,{recursive:true});}
});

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
    await assert.rejects(observeJ4SafariDownload(root,{...witness,lapse:0}),/J4_SAFARI_SYSTEM_DOWNLOAD_MISSING/);
  }finally{rmSync(root,{recursive:true});}
});
