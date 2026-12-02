import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import {checkCandidateFileEnvelope,fileCapacityCandidate,verifyCandidateFile} from '../scripts/j5/private-file-capacity-candidate.mjs';
import {assetLimit} from '../lib/assets/contract.ts';
import {fixturePdf,fixturePng} from './fixtures/private-assets.mjs';

const image={create:{width:32,height:24,channels:3,background:'#174528'}};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const cases=[
  {kind:'avatar',mime:'image/png',name:'avatar.png',create:async()=>fixturePng},
  {kind:'image',mime:'image/jpeg',name:'project.jpeg',create:()=>sharp(image).jpeg().toBuffer()},
  {kind:'image',mime:'image/webp',name:'project.webp',create:()=>sharp(image).webp().toBuffer()},
];

test('isolated capacity candidate checks complete single-frame image bytes',async()=>{
  for(const {create,...file} of cases){
    const bytes=await create();
    assert.deepEqual(await verifyCandidateFile({...file,bytes}),{...Object.fromEntries(Object.entries(file).filter(([key])=>key!=='name')),
      size:bytes.length,sha256:hash(bytes)});
    await assert.rejects(verifyCandidateFile({...file,bytes:bytes.subarray(0,-1)}),/CANDIDATE_FILE_STRUCTURE/);
    await assert.rejects(verifyCandidateFile({...file,bytes:Buffer.concat([bytes,Buffer.alloc(1)])}),/CANDIDATE_FILE_STRUCTURE/);
    await assert.rejects(verifyCandidateFile({...file,name:'wrong.heic',bytes}),/CANDIDATE_FILE_NAME/);
  }
  assert.equal(assetLimit('image'),65536);
  await assert.rejects(verifyCandidateFile({...cases[1],bytes:fixturePng}),/CANDIDATE_FILE_STRUCTURE/);
  const tooMany=await sharp({create:{...image.create,width:2001,height:2000}}).png().toBuffer();
  await assert.rejects(verifyCandidateFile({...cases[0],bytes:tooMany}),/CANDIDATE_FILE_DIMENSIONS/);
  const frame=Buffer.alloc(32*24*3*2,63);
  frame.fill(191,32*24*3);
  const animated=await sharp(frame,{raw:{width:32,height:48,pageHeight:24,channels:3}}).webp().toBuffer();
  await assert.rejects(verifyCandidateFile({...cases[2],bytes:animated}),/CANDIDATE_FILE_STRUCTURE/);
});

test('isolated capacity candidate verifies both language slots at the exact static PDF byte limit',async()=>{
  assert.equal(assetLimit('pdf-en'),5*1024**2);
  for(const {kind,mime,name} of [...cases,{kind:'pdf-en',mime:'application/pdf',name:'cv.pdf'}]){
    const max=fileCapacityCandidate.bytes[mime];
    for(const size of [max-1,max])assert.ok(checkCandidateFileEnvelope(kind,mime,name,size));
    assert.throws(()=>checkCandidateFileEnvelope(kind,mime,name,max+1),/CANDIDATE_FILE_SIZE/);
  }
  const mime='application/pdf',max=fileCapacityCandidate.bytes[mime];
  for(const kind of ['pdf-zh','pdf-en']){
    const sample=Buffer.from(await fixturePdf(false,'Synthetic '+kind));
    const point=sample.lastIndexOf('startxref');
    assert.ok(point>0);
    const bytes=Buffer.concat([sample.subarray(0,point),Buffer.alloc(max-sample.length,32),sample.subarray(point)]);
    assert.equal(bytes.length,max);
    const name=kind+'.pdf';
    assert.deepEqual(await verifyCandidateFile({kind,mime,name,bytes}),{kind,mime,size:max,sha256:hash(bytes)});
    await assert.rejects(verifyCandidateFile({kind,mime,name,bytes:Buffer.concat([bytes,Buffer.alloc(1)])}),/CANDIDATE_FILE_SIZE/);
  }
  await assert.rejects(verifyCandidateFile({kind:'pdf-en',mime,name:'cv.pdf',bytes:await fixturePdf(true)}),/CANDIDATE_FILE_PDF/);
});
