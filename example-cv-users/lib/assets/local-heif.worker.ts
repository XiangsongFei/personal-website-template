import createDecoder from './heif-decoder/heif-decoder.mjs';
import {heifDecoderAssetPath,heifDecoderSha256} from './heif-decoder/asset-path.ts';
import {localImageLimit,validLocalDimensions} from './local-file-contract.ts';
import {checkHeifContainer} from './local-heif-structure.ts';
import {exifOrientation} from './local-image-structure.ts';

export type HeifPicture={pixels:ArrayBuffer;width:number;height:number;originalWidth:number;originalHeight:number;orientation:number;colorSpace:'srgb'|'display-p3'};
export type HeifWorkerResult=HeifPicture|'invalid'|'dimensions'|'unsupported'|'unavailable';
type Decoder={
  HEAPU8:Uint8Array<ArrayBuffer>;
  _malloc:(length:number)=>number;
  _ecv_heif_version:()=>number;
  _ecv_heif_decode:(ptr:number,length:number,edge:number)=>number;
  _ecv_heif_output:()=>number;
};

let started=false;
self.onmessage=async (event:MessageEvent<{file:Blob;edge:number}>)=>{
  if(started)return;
  started=true;
  const {file,edge}=event.data;
  try{
    if(!(file instanceof Blob)||file.size>localImageLimit||![768,3072].includes(edge)){
      self.postMessage('invalid');return;
    }
    const bytes=new Uint8Array(await file.arrayBuffer());
    const container=checkHeifContainer(bytes);
    if(container!=='still'){self.postMessage(container??'invalid');return;}
    const url=new URL(heifDecoderAssetPath,self.location.href);
    if(url.origin!==self.location.origin)throw Error('Invalid decoder location');
    const response=await fetch(url,{credentials:'same-origin',redirect:'error'});
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/wasm')throw Error('Decoder unavailable');
    const binary=await response.arrayBuffer();
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',binary));
    if(Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('')!==heifDecoderSha256)throw Error('Unexpected decoder bytes');
    const decoder:Decoder=await createDecoder({wasmBinary:binary});
    if(decoder._ecv_heif_version()!==0x01170700)throw Error('Unexpected decoder version');
    const address=decoder._malloc(bytes.length);
    if(!address)throw Error('Decoder unavailable');
    decoder.HEAPU8.set(bytes,address);
    self.postMessage('decoding');
    const status=decoder._ecv_heif_decode(address,bytes.length,edge);
    if(status!==0){self.postMessage(status===2?'unsupported':status===3?'dimensions':'invalid');return;}
    const view=new DataView(decoder.HEAPU8.buffer,decoder._ecv_heif_output(),32);
    const size=(index:number)=>view.getUint32(index*4,true);
    const [width,height,originalWidth,originalHeight,color,pixelStart,exif,exifLength]=Array.from({length:8},(_,index)=>size(index));
    const byteCount=width*height*4;
    if(!validLocalDimensions(originalWidth,originalHeight)||!validLocalDimensions(width,height)||
        Math.max(width,height)>edge||pixelStart===0||pixelStart+byteCount>decoder.HEAPU8.length){
      self.postMessage('invalid');return;
    }
    let orientation=1;
    if(exif&&exifLength>=12&&exif+exifLength<=decoder.HEAPU8.length){
      const tiffOffset=4+new DataView(decoder.HEAPU8.buffer,exif,4).getUint32(0);
      if(tiffOffset<=exifLength-8)orientation=exifOrientation(decoder.HEAPU8,exif+tiffOffset,exif+exifLength)??1;
    }
    const pixels=decoder.HEAPU8.slice(pixelStart,pixelStart+byteCount).buffer;
    const result:HeifPicture={pixels,width,height,originalWidth,originalHeight,orientation,colorSpace:color===1?'display-p3':'srgb'};
    self.postMessage(result,{transfer:[pixels]});
  }catch{
    self.postMessage('unavailable');
  }
};
