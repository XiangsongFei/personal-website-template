import {localMaxThumbnailBytes,validLocalDimensions,type LocalImageMime,type LocalMime} from './local-file-contract.ts';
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

async function thumbnail(file:File,mime:LocalImageMime,signal:AbortSignal){
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(signal.aborted)return;
  const header=inspectLocalImage(bytes,mime);
  if(!header)return;
  if(header.png&&!await checkPngScanlines(header.png.segments,header.png.strides,signal))return;
  if(signal.aborted)return;

  const source=header.source?new Blob(header.source,{type:mime}):file.slice(0,file.size,mime);
  const url=URL.createObjectURL(source);
  const image=new Image();
  const canvas=document.createElement('canvas');
  const abort=()=>image.removeAttribute('src');
  signal.addEventListener('abort',abort,{once:true});
  try{
    image.src=url;
    await image.decode();
    const {naturalWidth:width,naturalHeight:height}=image;
    if(signal.aborted||!validLocalDimensions(width,height)||width!==header.width||height!==header.height)return;
    const context=canvas.getContext('2d');
    if(!context)return;
    // The decoder receives an image without EXIF orientation. Applying it
    // here produces the same thumbnail in Safari and Chromium.
    const orientation=header.orientation??1,transpose=orientation>=5;
    for(let edge=768;edge>=160&&!signal.aborted;edge=Math.floor(edge*.6)){
      const scale=Math.min(1,edge/Math.max(width,height));
      const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
      const displayWidth=canvas.width=transpose?h:w;
      const displayHeight=canvas.height=transpose?w:h;
      const placements:[number,number,number,number,number,number][]=[
        [1,0,0,1,0,0],[-1,0,0,1,displayWidth,0],[-1,0,0,-1,displayWidth,displayHeight],[1,0,0,-1,0,displayHeight],
        [0,1,1,0,0,0],[0,1,-1,0,displayWidth,0],[0,-1,-1,0,displayWidth,displayHeight],[0,-1,1,0,0,displayHeight],
      ];
      context.setTransform(...placements[orientation-1]);
      context.drawImage(image,0,0,w,h);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,mime,.86));
      if(blob&&blob.size<=localMaxThumbnailBytes&&!signal.aborted)return blob;
    }
  }finally{
    signal.removeEventListener('abort',abort);
    abort();
    URL.revokeObjectURL(url);
    canvas.width=canvas.height=0;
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

export async function checkExperienceFile(file:File,mime:LocalMime,signal:AbortSignal):Promise<Blob|true|undefined>{
  if(signal.aborted)return;
  if(mime==='application/pdf')return await checkPdf(file,signal)?true:undefined;
  return thumbnail(file,mime,signal);
}
