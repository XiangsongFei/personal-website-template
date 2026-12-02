import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {inspectLocalImage} from '../../lib/assets/local-image-structure.ts';
import {validateStaticPdf} from '../../lib/assets/static-pdf.mjs';

const MiB=1024**2;
export const fileCapacityCandidate=Object.freeze({
  bytes:Object.freeze({'image/png':MiB,'image/jpeg':2*MiB,'image/webp':2*MiB,'application/pdf':6*MiB}),
  maxEdge:4096,
  maxPixels:4_000_000,
  restoreInventoryBytes:32*MiB,
});
const formats=new Map([
  ['image/png',{decode:'png',extensions:['png']}],
  ['image/jpeg',{decode:'jpeg',extensions:['jpg','jpeg']}],
  ['image/webp',{decode:'webp',extensions:['webp']}],
  ['application/pdf',{extensions:['pdf']}],
]);
const imageKinds=new Set(['avatar','image']);
const pdfKinds=new Set(['pdf-zh','pdf-en']);
const imageOptions={failOn:'warning',limitInputPixels:fileCapacityCandidate.maxPixels,sequentialRead:true,pages:1};

export function checkCandidateFileEnvelope(kind,mime,name,size) {
  const details=formats.get(mime);
  if(!details||!(mime==='application/pdf'?pdfKinds.has(kind):imageKinds.has(kind)))throw Error('CANDIDATE_FILE_TYPE');
  if(typeof name!=='string'||name.length>128||/[\\/\x00-\x1f\x7f]/.test(name)||
    !details.extensions.some(extension=>name.toLowerCase().endsWith('.'+extension)))
    throw Error('CANDIDATE_FILE_NAME');
  if(!Number.isSafeInteger(size)||size<1||size>fileCapacityCandidate.bytes[mime])throw Error('CANDIDATE_FILE_SIZE');
  return details;
}

// A Node verifier lab only. The edge runtime only has to bound compressed bytes.
// Decoding always consumes the exact bytes whose digest is returned.
export async function verifyCandidateFile({kind,mime,name,bytes}) {
  if(!(bytes instanceof Uint8Array))throw Error('CANDIDATE_FILE_BYTES');
  const details=checkCandidateFileEnvelope(kind,mime,name,bytes.byteLength);
  if(mime==='application/pdf'){
    await validateStaticPdf(bytes,value=>Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString('latin1'),
      ()=>{throw Error('CANDIDATE_FILE_PDF');},fileCapacityCandidate.bytes[mime]);
  }else{
    const structure=inspectLocalImage(bytes,mime);
    if(!structure)throw Error('CANDIDATE_FILE_STRUCTURE');
    const {width,height}=structure;
    if(width>fileCapacityCandidate.maxEdge||height>fileCapacityCandidate.maxEdge||width*height>fileCapacityCandidate.maxPixels)
      throw Error('CANDIDATE_FILE_DIMENSIONS');
    try {
      const decoder=sharp(bytes,imageOptions);
      const metadata=await decoder.metadata();
      if(metadata.format!==details.decode||metadata.width!==width||metadata.height!==height||(metadata.pages??1)!==1)
        throw Error('IMAGE_METADATA');
      const {info}=await decoder.toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
      if(info.width!==width||info.height!==height||info.channels!==4||info.size!==width*height*4)throw Error('IMAGE_PIXELS');
    }catch{throw Error('CANDIDATE_FILE_DECODE');}
  }
  return {kind,mime,size:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')};
}
