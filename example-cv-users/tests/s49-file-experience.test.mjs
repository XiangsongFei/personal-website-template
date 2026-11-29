import assert from 'node:assert/strict';
import test from 'node:test';
import {PDFDocument} from 'pdf-lib';
import {checkExperienceFile} from '../lib/assets/local-file-validation.ts';
import {fixturePdf,fixturePng} from './fixtures/private-assets.mjs';

test('local file checks keep the existing bounded PNG and static PDF contract',async()=>{
  const signal=new AbortController().signal;
  const png=bytes=>new File([bytes],'portrait.png',{type:'image/png'});
  assert.equal(await checkExperienceFile('avatar',png(fixturePng),signal),true);
  assert.equal(await checkExperienceFile('image',png(fixturePng.subarray(0,-1)),signal),false);
  const damaged=Buffer.from(fixturePng);
  damaged[31]^=1;
  assert.equal(await checkExperienceFile('avatar',png(damaged),signal),false);
  assert.equal(await checkExperienceFile('avatar',png(Buffer.alloc(65_537)),signal),false);
  assert.equal(await checkExperienceFile('avatar',png(fixturePng),AbortSignal.abort()),false);

  const pdf=bytes=>new File([bytes],'résumé.pdf',{type:'application/pdf'});
  assert.equal(await checkExperienceFile('pdf-zh',pdf(await fixturePdf()),signal),true);
  await assert.rejects(checkExperienceFile('pdf-en',pdf(await fixturePdf(true)),signal),/Invalid local PDF/);
  const long=await PDFDocument.create();
  for(let i=0;i<21;i++)long.addPage();
  await assert.rejects(checkExperienceFile('pdf-zh',pdf(await long.save({useObjectStreams:false})),signal),/Invalid local PDF/);
  await assert.rejects(checkExperienceFile('pdf-en',pdf(Buffer.alloc(5*1024*1024+1)),signal),/Invalid local PDF/);
});
