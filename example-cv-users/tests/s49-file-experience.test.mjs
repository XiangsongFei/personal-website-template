import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {localFileLimit,localFileMime,localImageLimit,localPdfLimit,localStorageLimit,validLocalDimensions} from '../lib/assets/local-file-contract.ts';
import {inspectLocalImage} from '../lib/assets/local-image-structure.ts';
import {validateStaticPdf} from '../lib/assets/static-pdf.mjs';
import {assetLimit,assetMime,maxFiles} from '../lib/assets/contract.ts';
import {byteInventory,fileBackupLimit} from '../scripts/j4/file-backup.mjs';
import {fixturePdf,fixturePng} from './fixtures/private-assets.mjs';
import {fixtureWebp,sizedPdfParts} from './fixtures/s49-local-media.mjs';

test('the local file contract expands only the browser workspace',()=>{
  assert.equal(localFileLimit('avatar'),10*1024*1024);
  assert.equal(localFileLimit('image'),localImageLimit);
  assert.equal(localFileLimit('pdf-zh'),20*1024*1024);
  assert.equal(localStorageLimit,100*1024*1024);
  assert.equal(maxFiles,64);
  assert.equal(assetLimit('image'),64*1024);
  assert.equal(assetLimit('pdf-zh'),5*1024*1024);
  assert.equal(assetMime('image'),'image/png');
  for(const [name,type] of [['phone.JPG','image/jpeg'],['photo.jpeg','image/jpeg'],['art.PNG','image/png'],['card.webp','image/webp'],['photo.heic','image/heic'],['photo.heif','image/heif']]){
    assert.equal(localFileMime('avatar',{name,type}),type);
    assert.equal(localFileMime('image',{name,type:''}),type);
    assert.equal(localFileMime('pdf-en',{name,type}),undefined);
  }
  for(const [name,type] of [['card.webp','image/png'],['image.heic','image/heic-sequence'],['image.avif','image/avif'],['icon.svg','image/svg+xml'],['icon','image/png']])
    assert.equal(localFileMime('avatar',{name,type}),undefined);
  assert.equal(validLocalDimensions(6000,4000),true);
  assert.equal(validLocalDimensions(6001,4000),false);
  assert.equal(validLocalDimensions(8193,2),false);
});

test('J4 backup budget covers the six current objects but not the matching browser limits',()=>{
  // Include earlier versions that survive replacement, not just the final four slots.
  const kinds=['avatar','image','pdf-zh','pdf-en','avatar','pdf-zh'];
  const siteId=randomUUID();
  const inventory=byteInventory('j4-0123456789abcdef',kinds.map(kind=>({kind,siteId,assetId:randomUUID(),
    objectVersion:randomUUID(),nativeVersion:randomUUID(),size:assetLimit(kind),sha256:'f'.repeat(64)})));
  const total=inventory.reduce((bytes,asset)=>bytes+asset.size,0);
  assert.equal(total,15*1024*1024+192*1024);
  assert.equal(fileBackupLimit,32*1024*1024);
  assert.ok(total<=fileBackupLimit);
  assert.equal(kinds.reduce((bytes,kind)=>bytes+localFileLimit(kind),0),90*1024*1024);
  assert.ok(kinds.reduce((bytes,kind)=>bytes+(assetMime(kind)==='image/png'?localImageLimit:assetLimit(kind)),0)>fileBackupLimit);
  assert.ok(kinds.reduce((bytes,kind)=>bytes+(assetMime(kind)==='application/pdf'?localPdfLimit:assetLimit(kind)),0)>fileBackupLimit);
});

test('image structure rejects wrong formats, truncation, damage, and animation before decode',()=>{
  const png=inspectLocalImage(fixturePng,'image/png');
  assert.deepEqual([png.width,png.height],[96,96]);
  assert.ok(png.png.strides.length>0);
  assert.equal(inspectLocalImage(fixturePng.subarray(0,-1),'image/png'),undefined);
  const damaged=Buffer.from(fixturePng);damaged[31]^=1;
  assert.equal(inspectLocalImage(damaged,'image/png'),undefined);
  assert.equal(inspectLocalImage(fixturePng,'image/jpeg'),undefined);
  assert.deepEqual(inspectLocalImage(fixtureWebp,'image/webp'),{width:72,height:48});
  assert.equal(inspectLocalImage(fixtureWebp.subarray(0,-1),'image/webp'),undefined);
  const animated=Buffer.from(fixtureWebp);
  animated.write('ANIM',12);
  assert.equal(inspectLocalImage(animated,'image/webp'),undefined);
});

test('a local PDF at 20 MiB keeps static restrictions while the server default stays at 5 MiB',async()=>{
  const decode=bytes=>Buffer.from(bytes).toString('latin1');
  const invalid=()=>{throw Error('Invalid static PDF');};
  const bytes=await fixturePdf();
  await validateStaticPdf(bytes,decode,invalid);
  await assert.rejects(validateStaticPdf(await fixturePdf(true),decode,invalid,localPdfLimit),/Invalid static PDF/);
  const long=await PDFDocument.create();
  for(let i=0;i<21;i++)long.addPage();
  await assert.rejects(validateStaticPdf(await long.save({useObjectStreams:false}),decode,invalid,localPdfLimit),/Invalid static PDF/);
  const {before,contentLength,after}=sizedPdfParts(localPdfLimit);
  const large=Buffer.concat([Buffer.from(before),Buffer.alloc(contentLength,32),Buffer.from(after)]);
  assert.equal(large.length,localPdfLimit);
  await validateStaticPdf(large,decode,invalid,localPdfLimit);
  await assert.rejects(validateStaticPdf(large,decode,invalid),/Invalid static PDF/);
  await assert.rejects(validateStaticPdf(Buffer.concat([large,Buffer.from(' ')]),decode,invalid,localPdfLimit),/Invalid static PDF/);
});
