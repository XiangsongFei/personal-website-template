import assert from 'node:assert/strict';
import test from 'node:test';
import {PDFDocument,PDFName} from 'pdf-lib';
import {fixturePng} from './fixtures/private-assets.mjs';
import {assignExperienceFile,clearFileExperience,experienceBlob,experienceFileLifetime,experienceUrl,
  readFileExperience,removeExperienceFile,removeFailedExperienceFile,resetFileExperience,selectExperienceFile,
  verifyFileExperience} from '../lib/assets/local-experience.ts';
import {workspaceScopeHeader} from '../lib/editor/introduction-dto.ts';
import {validateStaticPdf} from '../lib/assets/static-pdf.mjs';
import {checkExperienceFile} from '../lib/assets/local-file-validation.ts';

test('confirmed deletion revokes only its file and preserves the shared identity until confirmation',async context=>{
  const scope='scope-local-test';
  const project=crypto.randomUUID();
  const slot='project:'+project;
  const setup=context.mock;
  setup.method(globalThis,'fetch',async()=>new Response(null,{headers:{[workspaceScopeHeader]:scope}}));
  const restore=[
    ['window',globalThis.window],
    ['document',globalThis.document],
    ['Image',globalThis.Image],
  ];
  globalThis.window=new EventTarget();
  globalThis.Image=class {
    naturalWidth=96;
    naturalHeight=96;
    decode(){return Promise.resolve();}
    removeAttribute(){}
  };
  globalThis.document={createElement:()=>({
    getContext:()=>({setTransform(){},drawImage(){}}),
    toBlob(callback){callback(new Blob(['preview'],{type:'image/png'}));},
  })};
  context.after(()=>{
    clearFileExperience();
    for(const [name,value] of restore)if(value===undefined)delete globalThis[name];else globalThis[name]=value;
  });

  await verifyFileExperience(scope);
  const file=(name,type='image/png')=>new File([fixturePng],name,{type});
  const first=await selectExperienceFile(scope,'image',file('one.png'));
  const second=await selectExperienceFile(scope,'avatar',file('two.png'));
  const read=()=>readFileExperience(scope);
  const {lifetime}=read();
  const fileLifetime=experienceFileLifetime(lifetime,first);
  const url=experienceUrl(lifetime,first,experienceBlob(lifetime,first,'thumbnail'));
  const otherUrl=experienceUrl(lifetime,second,experienceBlob(lifetime,second,'thumbnail'));
  const revoke=setup.method(URL,'revokeObjectURL');
  assignExperienceFile(scope,'avatar',first,[project]);
  assignExperienceFile(scope,slot,first,[project]);
  removeExperienceFile(scope,first,['avatar'],[project]);
  assert.equal(read().files.size,2);
  assert.deepEqual(read().references,{avatar:first,[slot]:first});
  assert.equal(fileLifetime.signal.aborted,false);
  removeExperienceFile(scope,first,['avatar',slot],[project]);
  assert.deepEqual(read().references,{});
  assert.deepEqual([...read().files.keys()],[second]);
  assert.equal(read().bytes,fixturePng.length);
  assert.equal(fileLifetime.signal.aborted,true);
  assert.equal(experienceBlob(lifetime,first,'download'),undefined);
  assert.deepEqual(revoke.mock.calls.map(call=>call.arguments),[[url]]);
  assert.equal(experienceFileLifetime(lifetime,second).signal.aborted,false);
  assert.ok(otherUrl);

  for(let i=0;i<25;i++)await selectExperienceFile(scope,'avatar',file('failed-'+i+'.jpg','image/jpeg'));
  const failures=read().failures;
  assert.equal(failures.length,24);
  assert.equal(failures[0].reason,'mismatch');
  assert.ok(failures.every(failed=>Object.values(failed).every(value=>!(value instanceof Blob))));
  assert.equal(read().bytes,fixturePng.length);
  const pause=Promise.withResolvers();
  const retried=file('retry.png');
  const slice=retried.slice.bind(retried);
  retried.slice=(...args)=>{
    const blob=slice(...args);
    const bytes=blob.arrayBuffer.bind(blob);
    blob.arrayBuffer=async()=>{await pause.promise;return bytes();};
    return blob;
  };
  const checking=selectExperienceFile(scope,'avatar',retried,'avatar',failures[0].id);
  removeFailedExperienceFile(scope,failures[0].id);
  pause.resolve();
  assert.equal(await checking,undefined);
  assert.equal(read().files.size,1);
  assert.equal(read().failures.length,23);
  resetFileExperience(scope);
  assert.equal(read().failures.length,0);
  assert.equal(experienceBlob(lifetime,second,'download'),undefined);
});

test('a valid static PDF beyond twenty pages reports the page limit',async()=>{
  const doc=await PDFDocument.create();
  for(let i=0;i<21;i++)doc.addPage();
  const bytes=await doc.save({useObjectStreams:false});
  const reject=reason=>{throw Error(reason??'invalid PDF');};
  await assert.rejects(validateStaticPdf(bytes,data=>new TextDecoder('latin1').decode(data),reject),{message:'pages'});
});

test('local PDF diagnostics retain the static document restrictions',async()=>{
  const doc=await PDFDocument.create();
  doc.addPage();
  const decode=data=>new TextDecoder('latin1').decode(data);
  const reject=reason=>{throw Error(reason??'invalid PDF');};
  const valid=await doc.save({useObjectStreams:false});
  await validateStaticPdf(valid,decode,reject);
  const compressed=await doc.save();
  await assert.rejects(validateStaticPdf(compressed,decode,reject),{message:'structure'});
  const classic=Buffer.from(valid);
  const mislabeled=Buffer.from(classic);
  mislabeled[0]=0x41;
  await assert.rejects(validateStaticPdf(mislabeled,decode,reject),{message:'format'});
  const encrypted=Buffer.from(classic.toString('latin1').replace('startxref','/Encrypt\nstartxref'),'latin1');
  await assert.rejects(validateStaticPdf(encrypted,decode,reject),{message:'encrypted'});
  doc.getPage(0).node.set(PDFName.of('Annots'),doc.context.obj([]));
  await assert.rejects(validateStaticPdf(await doc.save({useObjectStreams:false}),decode,reject),{message:'annotations'});
  doc.getPage(0).node.delete(PDFName.of('Annots'));
  doc.catalog.set(PDFName.of('OpenAction'),doc.context.obj({S:PDFName.of('JavaScript')}));
  await assert.rejects(validateStaticPdf(await doc.save({useObjectStreams:false}),decode,reject),{message:'active'});
});

test('an unreadable or partially available PDF reports a file read problem',async()=>{
  const signal=new AbortController().signal;
  const missing=new File([new Uint8Array(200)],'cloud.pdf',{type:'application/pdf'});
  missing.slice=()=>new Blob([]);
  assert.equal(await checkExperienceFile(missing,'application/pdf',signal),'pdf-read');
  missing.slice=()=>({arrayBuffer:async()=>{throw new DOMException('Unavailable','NotReadableError');}});
  assert.equal(await checkExperienceFile(missing,'application/pdf',signal),'pdf-read');
});
