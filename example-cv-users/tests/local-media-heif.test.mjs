import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import createDecoder from '../lib/assets/heif-decoder/heif-decoder.mjs';
import {checkHeifContainer} from '../lib/assets/local-heif-structure.ts';
import {localFileFitsSlot,localFileMime,localImageLimit} from '../lib/assets/local-file-contract.ts';

const local=name=>readFile(new URL(name,import.meta.url));
const wasm=await local('../lib/assets/heif-decoder/heif-decoder.wasm');
const landscape=await local('./fixtures/heif/s49-apple-p3-landscape.heic');
const rotated=await local('./fixtures/heif/s49-apple-p3-rotate.heic');

async function decode(file,edge=768){
  const decoder=await createDecoder({wasmBinary:wasm});
  assert.equal(decoder._ecv_heif_version(),0x01170700);
  const pointer=decoder._malloc(file.length);
  decoder.HEAPU8.set(file,pointer);
  const status=decoder._ecv_heif_decode(pointer,file.length,edge);
  if(status!==0)return {status};
  const header=new DataView(decoder.HEAPU8.buffer,decoder._ecv_heif_output(),32);
  const [width,height,originalWidth,originalHeight,color,offset]=Array.from({length:6},(_,i)=>header.getUint32(4*i,true));
  const pixel=(x,y)=>Array.from(decoder.HEAPU8.subarray(offset+4*(y*width+x),offset+4*(y*width+x)+4));
  return {status,width,height,originalWidth,originalHeight,color,pixel};
}

test('static HEIC and HEIF MIME use the original family, and generic PDFs fit only PDF slots',()=>{
  assert.equal(localFileMime('avatar',{name:'photo.HEIC',type:'image/heic'}),'image/heic');
  assert.equal(localFileMime('image',{name:'photo.heif',type:'image/heif'}),'image/heif');
  assert.equal(localFileMime('image',{name:'photo.heif',type:'image/png'}),undefined);
  assert.equal(localFileMime('avatar',{name:'movie.heic',type:'image/heic-sequence'}),undefined);
  assert.equal(localFileMime('pdf',{name:'resume.PDF',type:'application/pdf'}),'application/pdf');
  assert.ok(localFileFitsSlot('pdf','pdf-en')&&localFileFitsSlot('pdf','pdf-zh'));
  assert.equal(localFileFitsSlot('pdf','avatar'),false);
});

test('patched Wasm decodes Apple Display P3 main image, respects orientation and preserves full viewer dimensions',async()=>{
  assert.equal(checkHeifContainer(landscape),'still');
  const preview=await decode(landscape);
  assert.deepEqual([preview.status,preview.width,preview.height,preview.originalWidth,preview.originalHeight,preview.color],[0,768,512,1200,800,1]);
  const red=preview.pixel(100,100),green=preview.pixel(650,100);
  assert.ok(red[0]>180&&red[1]<65&&green[1]>170&&green[0]<65);
  const view=await decode(rotated,3072);
  assert.deepEqual([view.status,view.width,view.height,view.originalWidth,view.originalHeight,view.color],[0,800,1200,800,1200,1]);
  const topLeft=view.pixel(80,80),topRight=view.pixel(720,80);
  assert.ok(topLeft[2]>160&&topLeft[0]<65&&topRight[0]>180&&topRight[2]<65);
});

test('bounded HEIF validation rejects malformed, sequence, oversized and dimension-mismatched inputs',async()=>{
  assert.equal(checkHeifContainer(landscape.subarray(0,-10)),undefined);
  assert.equal(checkHeifContainer(new Uint8Array(localImageLimit+1)),undefined);
  const sequence=Buffer.from(landscape);
  sequence.write('msf1',8);
  assert.equal(checkHeifContainer(sequence),'unsupported');
  const inaccurate=Buffer.from(landscape);
  // Alter only the ordinary image metadata, leaving the synthetic HEVC picture intact.
  for(let offset=0;(offset=inaccurate.indexOf('ispe',offset+1))!==-1;){
    if(inaccurate.readUInt32BE(offset-4)===20)inaccurate.writeUInt32BE(9000,offset+8);
  }
  assert.equal((await decode(inaccurate)).status,3);
  const mismatch=Buffer.from(landscape);
  const base=mismatch.indexOf('ispe');
  assert.ok(base>0);
  mismatch.writeUInt32BE(mismatch.readUInt32BE(base+8)+1,base+8);
  assert.notEqual((await decode(mismatch)).status,0);
});
