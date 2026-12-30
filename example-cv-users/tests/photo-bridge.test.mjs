import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import {derivativeStore} from '../lib/assets/derivatives.node.mjs';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
test('integer resampling never exceeds the decoder area',async()=>{
 const script=await build({entryPoints:[fileURLToPath(new URL('../lib/assets/prepare-photo.ts',import.meta.url))],bundle:true,format:'esm',write:false});
 const {scaledDimensions}=await import('data:text/javascript;base64,'+Buffer.from(script.outputFiles[0].contents).toString('base64'));
 assert.deepEqual(scaledDimensions(2048,1620,1590),{width:1590,height:1257});
 assert.deepEqual(scaledDimensions(1620,2048,1590),{width:1257,height:1590});
 for(let h=1200;h<=2048;h++){
  const size=Math.min(1600,Math.floor(Math.sqrt(2000000/(2048*h))*2048));
  const d=scaledDimensions(2048,h,size);
  assert.equal(d.width,size);assert.ok(d.width*d.height<=2000000);
  assert.ok(Math.abs(d.height-d.width*h/2048)<1.01);
 }
});
test('only the explicit versioned path accepts a large pinned source',async t=>{
 const site=randomUUID(),asset=randomUUID(),store=derivativeStore(':memory:');
 t.after(()=>store.close());
 const raw=await sharp({create:{width:416,height:320,channels:3,background:'#462738'}}).png({compressionLevel:0}).toBuffer();
 // Match the browser encoder's strict chunk set. Keep a metadata rejection check.
 const chunks=[raw.subarray(0,8)];
 for(let i=8;i<raw.length;i+=12+raw.readUInt32BE(i)){
  if(raw.toString('ascii',i+4,i+8)!=='pHYs')chunks.push(raw.subarray(i,i+12+raw.readUInt32BE(i)));
 }
 const bytes=Buffer.concat(chunks);
 assert.ok(bytes.length>65536&&bytes.length<=819200);
 const pin={profile:'png-v2',kind:'image',sha256:createHash('sha256').update(bytes).digest('hex')};
 const run=(p,signal=new AbortController().signal)=>store.prepareV2(site,asset,new Blob([bytes]).stream(),p,signal);
 await assert.rejects(store.prepareV2(site,asset,new Blob([raw]).stream(),pin,new AbortController().signal),/PHOTO_CONTENT/);
 await assert.rejects(store.prepare(site,asset,bytes,pin.sha256),/IMAGE_INPUT/);
 await assert.rejects(run({...pin,sha256:'0'.repeat(64)}),/IMAGE_VERSION/);
 await assert.rejects(run(pin,AbortSignal.abort()),{name:'AbortError'});
 assert.equal(await store.derivative({site,asset}),undefined);
 await run(pin);
 const output=await store.derivative({site,asset});assert.ok(output.length<=65536);
 assert.equal((await sharp(output).metadata()).width,192);
});
