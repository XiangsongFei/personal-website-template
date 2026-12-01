import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {test} from 'node:test';
import {validateResumePdf} from '../lib/assets/pdf.node.mjs';
import {validateBoundedPNG} from '../lib/business/storage-png-validator.node.mjs';
import {fixturePdf,fixturePng,fixtureReplacementPng} from './fixtures/private-assets.mjs';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {byteInventory,copyStoppedFileBackend,observeRestoredFileBackend} from '../scripts/j4/file-backup.mjs';

const example={siteId:'11111111-1111-4111-8111-111111111111',assetId:'22222222-2222-4222-8222-222222222222',
  objectVersion:'33333333-3333-4333-8333-333333333333',nativeVersion:'44444444-4444-4444-8444-444444444444',kind:'avatar'};
test('J4 synthetic macOS byte backup preserves exact native version and MIME metadata', {skip:process.platform!=='darwin'}, t=>{
  const run='j4-'+randomBytes(8).toString('hex');
  const dir=suffix=>'/private/tmp/ecv-'+run+suffix;
  const labels=['','-backup','-restore'];
  for(const suffix of labels)mkdirSync(dir(suffix),{mode:0o700});
  t.after(()=>{for(const suffix of labels)rmSync(dir(suffix),{recursive:true});});
  const src=join(dir(''),'objects'), temp=join(dir('-backup'),'objects'), dst=join(dir('-restore'),'objects');
  mkdirSync(src,{mode:0o700});
  const bytes=Buffer.from('example-only object file bytes');
  const committed=[{...example,size:bytes.length,sha256:sha256(bytes)}];
  const [spec]=byteInventory(run,committed);
  assert.ok(spec.relative.endsWith('/33333333-3333-4333-8333-333333333333.png/44444444-4444-4444-8444-444444444444'));
  const file=join(src,spec.relative);
  mkdirSync(dirname(file),{mode:0o700,recursive:true});
  writeFileSync(file,bytes,{mode:0o600});
  const xattr=(key,value)=>execFileSync('/usr/bin/xattr',['-w','com.apple.metadata.supabase.'+key,value,file]);
  xattr('content-type','image/png');
  xattr('cache-control','no-store');
  symlinkSync(file,join(src,'out-of-scope'));
  assert.throws(()=>copyStoppedFileBackend(run,{source:src,destination:temp,committed}),/J4_FILE_LINK_OR_SPECIAL/);
  rmSync(join(src,'out-of-scope'));
  const image=copyStoppedFileBackend(run,{source:src,destination:temp,committed});
  assert.throws(()=>copyStoppedFileBackend(run,{source:temp,destination:dst,committed,expected:[]}),/J4_FILE_BACKUP_CHANGED/);
  assert.deepEqual(copyStoppedFileBackend(run,{source:temp,destination:dst,committed,expected:image.manifest}),image);
  assert.throws(()=>copyStoppedFileBackend(run,{source:temp,destination:dst,committed,expected:image.manifest}),/EEXIST/);
  assert.throws(()=>byteInventory(run,[...committed,...committed]),/J4_FILE_DUPLICATE/);
  assert.throws(()=>byteInventory(run,[{...committed[0],nativeVersion:'../../wrong'}]),/J4_FILE_INVENTORY/);
});

test('J4 Stock Storage FileBackend reads restored PNG and bilingual PDF at their fixed native versions',
  {skip:process.platform!=='darwin'||!process.env.J4_TEST_STORAGE_SOURCE}, async t=>{
    const source=process.env.J4_TEST_STORAGE_SOURCE;
    const run='j4-'+randomBytes(8).toString('hex');
    const root='/private/tmp/ecv-'+run;
    const labels=['','-backup','-restore'];
    for(const label of labels)mkdirSync(root+label,{mode:0o700});
    t.after(()=>{for(const label of labels)rmSync(root+label,{recursive:true});});
    const sourceObjects=root+'/objects', backup=root+'-backup/objects', restore=root+'-restore/objects';
    mkdirSync(sourceObjects,{mode:0o700});
    const profiles=[
      {kind:'avatar',bytes:fixturePng},
      {kind:'avatar',bytes:fixtureReplacementPng},
      {kind:'pdf-zh',bytes:await fixturePdf(false,'合成中文简历')},
      {kind:'pdf-en',bytes:await fixturePdf(false,'Synthetic English résumé')},
    ].map(row=>({...row,assetId:randomUUID(),objectVersion:randomUUID(),nativeVersion:randomUUID(),siteId:example.siteId}));
    const committed=profiles.map(({bytes,...row})=>({...row,size:bytes.length,sha256:sha256(bytes)}));
    const script=`
      import assert from 'node:assert/strict';
      import {Readable} from 'node:stream';
      import {buffer} from 'node:stream/consumers';
      const [root,run,key,version,mime,fixture,mode]=process.argv.slice(1);
      const {FileBackend}=await import(root+'/dist/storage/backend/file.js');
      const {TenantLocation}=await import(root+'/dist/storage/locator.js');
      const expected=Buffer.from(fixture,'base64');
      const locator=new TenantLocation(run);
      const location=locator.getKeyLocation({tenantId:run,bucketId:'users-site-assets-private',objectName:key});
      const backend=new FileBackend();
      if(mode==='write'){
        const upload=await backend.uploadObject(locator.getRootLocation(),location,version,Readable.from([expected]),
          mime,'private, no-store',undefined,expected.length);
        assert.equal(upload.httpStatusCode,200);
      }
      const object=await backend.getObject(locator.getRootLocation(),location,version,{});
      assert.equal(object.httpStatusCode,200);
      assert.equal(object.metadata.mimetype,mime);
      assert.equal(object.metadata.cacheControl,'private, no-store');
      assert.equal(object.metadata.contentLength,expected.length);
      const bytes=await buffer(object.body);
      assert.deepEqual(bytes,expected);
      await assert.rejects(backend.getObject(locator.getRootLocation(),location,'ffffffff-ffff-4fff-8fff-ffffffffffff',{}));
      process.stdout.write(bytes);
    `;
    const nativeNode=join(source,'toolchain/node-v26.13.1-darwin-arm64/bin/node');
    const inventory=byteInventory(run,committed);
    function observe(directory,mode,profile){
      const entry=inventory.find(row=>row.assetId===profile.assetId);
      const objectKey=entry.relative.split('/').slice(3,-1).join('/');
      return execFileSync(nativeNode,['--input-type=module','-e',script,source,run,objectKey,entry.nativeVersion,
        entry.mime,Buffer.from(profile.bytes).toString('base64'),mode],{
        cwd:directory,timeout:10000,env:{PATH:'/usr/bin:/bin',STORAGE_BACKEND:'file',TENANT_ID:run,GLOBAL_S3_BUCKET:run,
          STORAGE_FILE_BACKEND_PATH:directory,TUS_USE_FILE_VERSION_SEPARATOR:'false',
          AUTH_JWT_SECRET:randomBytes(32).toString('hex'),DATABASE_URL:'postgres://unused:unused@127.0.0.1:1/never'},
      });
    }
    for(const item of profiles)observe(sourceObjects,'write',item);
    const snapshot=copyStoppedFileBackend(run,{source:sourceObjects,destination:backup,committed});
    assert.deepEqual(copyStoppedFileBackend(run,{source:backup,destination:restore,committed,expected:snapshot.manifest}),snapshot);
    assert.deepEqual(observeRestoredFileBackend(run,committed),snapshot);
    for(const item of profiles){
      const restored=observe(restore,'read',item);
      assert.deepEqual(restored,Buffer.from(item.bytes));
      if(item.kind==='avatar')assert.equal(validateBoundedPNG(restored,{mime_type:'image/png',maxPixels:2_000_000}).valid,true);
      else await validateResumePdf(restored);
    }
  });
