import {isHeifMime,localMaxThumbnailBytes,validLocalDimensions,type LocalImageMime,type LocalMime} from './local-file-contract.ts';
import {inspectLocalImage} from './local-image-structure.ts';

async function checkPngScanlines(segments:BlobPart[],strides:readonly number[],signal:AbortSignal){
  const packed=new Blob(segments);
  let offset=0;
  const chunks=new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller){
      if(signal.aborted||offset===packed.size){controller.close();return;}
      // Bound how much compressed input the native inflater sees in one turn.
      const end=Math.min(offset+8192,packed.size);
      const bytes=new Uint8Array(await packed.slice(offset,end).arrayBuffer());
      offset=end;
      controller.enqueue(bytes);
    },
  });
  const reader=chunks.pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  let row=0,toFilter=0;
  try{
    while(!signal.aborted){
      const {value,done}=await reader.read();
      if(done)return !signal.aborted&&row===strides.length&&toFilter===0;
      let next=toFilter;
      while(next<value.length){
        if(row>=strides.length||value[next]>4)return false;
        next+=strides[row++];
      }
      toFilter=next-value.length;
    }
    return false;
  }finally{
    signal.removeEventListener('abort',cancel);
    cancel();
  }
}

type ImagePreview={blob:Blob;width:number;height:number;originalWidth:number;originalHeight:number};
const displaySize=(w:number,h:number,orientation:number)=>orientation>=5?[h,w]:[w,h];
const placements=(width:number,height:number):[number,number,number,number,number,number][]=>[
  [1,0,0,1,0,0],[-1,0,0,1,width,0],[-1,0,0,-1,width,height],[1,0,0,-1,0,height],
  [0,1,1,0,0,0],[0,1,-1,0,width,0],[0,-1,-1,0,width,height],[0,-1,1,0,0,height],
];

async function drawPreview(source:CanvasImageSource, width:number, height:number, orientation:number, options:{
  maxEdge:768|3072;mime:string;signal:AbortSignal;originalWidth:number;originalHeight:number;colorSpace?:PredefinedColorSpace;
}):Promise<ImagePreview|undefined>{
  const {maxEdge,mime,signal,colorSpace}=options;
  const [originalWidth,originalHeight]=displaySize(options.originalWidth,options.originalHeight,orientation);
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('2d',{colorSpace});
  if(!context)return;
  try{
    for(let edge:number=maxEdge;edge>=160&&!signal.aborted;edge=Math.floor(edge*.6)){
      const scale=Math.min(1,edge/Math.max(width,height));
      const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
      const [displayWidth,displayHeight]=displaySize(w,h,orientation);
      canvas.width=displayWidth;canvas.height=displayHeight;
      context.setTransform(...placements(displayWidth,displayHeight)[orientation-1]);
      context.drawImage(source,0,0,w,h);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,maxEdge===768?.86:.9));
      const byteLimit=maxEdge===768?localMaxThumbnailBytes:24*1024*1024;
      if(blob&&blob.size<=byteLimit&&!signal.aborted)
        return {blob,width:displayWidth,height:displayHeight,originalWidth,originalHeight};
    }
  }finally{canvas.width=canvas.height=0;}
}

export async function createImagePreview(file:Blob,mime:LocalImageMime,maxEdge:768|3072,signal:AbortSignal){
  if(signal.aborted)return;
  if(isHeifMime(mime)){
    const {decodeLocalHeif}=await import('./local-heif.ts');
    const decoded=await decodeLocalHeif(file,maxEdge,signal);
    if(signal.aborted)return;
    if(decoded==='invalid')return;
    if(typeof decoded==='string')return decoded==='unsupported'?'heif-unsupported' as const:'heif-unavailable' as const;
    const {width,height,orientation,originalWidth,originalHeight,colorSpace}=decoded;
    const source=document.createElement('canvas');
    source.width=width;source.height=height;
    try{
      const context=source.getContext('2d',{colorSpace});
      if(!context)return 'heif-unsupported' as const;
      context.putImageData(new ImageData(new Uint8ClampedArray(decoded.pixels),width,height,{colorSpace}),0,0);
      const output=await drawPreview(source,width,height,orientation,
        {maxEdge,mime:'image/png',signal,originalWidth,originalHeight,colorSpace});
      return output;
    }finally{source.width=source.height=0;}
  }
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(signal.aborted)return;
  const header=inspectLocalImage(bytes,mime);
  if(!header)return;
  // The full PNG check ran at ingestion. A view only receives that same in-memory Blob.
  if(maxEdge===768&&header.png&&!await checkPngScanlines(header.png.segments,header.png.strides,signal))return;
  if(signal.aborted)return;

  const source=header.source?new Blob(header.source,{type:mime}):file.slice(0,file.size,mime);
  const url=URL.createObjectURL(source);
  const image=new Image();
  const abort=()=>image.removeAttribute('src');
  signal.addEventListener('abort',abort,{once:true});
  try{
    image.src=url;
    await image.decode();
    const {naturalWidth:width,naturalHeight:height}=image;
    if(signal.aborted||!validLocalDimensions(width,height)||width!==header.width||height!==header.height)return;
    return await drawPreview(image,width,height,header.orientation??1,{maxEdge,mime,signal,originalWidth:width,originalHeight:height});
  }finally{
    signal.removeEventListener('abort',abort);
    abort();
    URL.revokeObjectURL(url);
  }
}

function checkPdf(file:File,signal:AbortSignal){
  return new Promise<boolean>(resolve=>{
    if(signal.aborted){resolve(false);return;}
    const worker=new Worker(new URL('./local-pdf.worker.ts',import.meta.url),{type:'module'});
    const stop=()=>finish(false);
    const timer=window.setTimeout(stop,12_000);
    function finish(valid:boolean){
      window.clearTimeout(timer);
      signal.removeEventListener('abort',stop);
      worker.terminate();
      resolve(valid&&!signal.aborted);
    }
    signal.addEventListener('abort',stop,{once:true});
    worker.onmessage=event=>finish(event.data===true);
    worker.onerror=stop;
    worker.onmessageerror=stop;
    try{worker.postMessage(file);}catch{stop();}
  });
}

export async function checkExperienceFile(file:File,mime:LocalMime,signal:AbortSignal):Promise<Blob|true|'heif-unsupported'|'heif-unavailable'|undefined>{
  if(signal.aborted)return;
  if(mime==='application/pdf')return await checkPdf(file,signal)?true:undefined;
  const result=await createImagePreview(file,mime,768,signal);
  return typeof result==='string'?result:result?.blob;
}
