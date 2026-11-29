/// <reference types="vite/client" />
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {localPdfLimit} from './local-file-contract.ts';

const resources=import.meta.glob<string>(
  '/node_modules/pdfjs-dist/{cmaps,standard_fonts}/*.{bcmap,pfb,ttf}',
  {eager:true,query:'?url&inline',import:'default'},
);

class BundledPdfResources {
  async fetch({kind,filename}:{kind:string;filename:string}){
    const folder=kind==='cMapUrl'?'cmaps':kind==='standardFontDataUrl'?'standard_fonts':undefined;
    if(!folder||!filename||!/^[a-z0-9._-]+$/i.test(filename))throw Error('Unsupported PDF resource');
    const data=resources['/node_modules/pdfjs-dist/'+folder+'/'+filename];
    if(!data?.startsWith('data:')||!data.includes(';base64,'))throw Error('PDF resource unavailable');
    return Uint8Array.from(atob(data.split(',')[1]),char=>char.charCodeAt(0));
  }
}

type Scratch={canvas:HTMLCanvasElement;context:CanvasRenderingContext2D};
class BoundedPdfCanvases {
  private areas=new Map<Scratch,number>();
  private pixels=0;
  create(width:number,height:number){
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('2d');
    if(!context)throw Error('Canvas unavailable');
    const scratch={canvas,context};
    this.reset(scratch,width,height);
    return scratch;
  }
  reset(scratch:Scratch,width:number,height:number){
    const area=width*height,previous=this.areas.get(scratch)??0;
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      width>8192||height>8192||this.pixels-previous+area>16_000_000)throw Error('PDF canvas limit');
    scratch.canvas.width=width;
    scratch.canvas.height=height;
    this.areas.set(scratch,area);
    this.pixels+=area-previous;
  }
  getNoAlphaContext(canvas:HTMLCanvasElement){
    return canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  }
  destroy(scratch:Scratch){
    const pixels=this.areas.get(scratch);
    if(pixels===undefined)return;
    this.pixels-=pixels;
    this.areas.delete(scratch);
    scratch.canvas.width=scratch.canvas.height=0;
    Object.assign(scratch,{canvas:null,context:null});
  }
  clear(){
    for(const scratch of this.areas.keys())this.destroy(scratch);
  }
}

export async function openLocalPdf(blob:Blob,signal:AbortSignal){
  if(blob.type!=='application/pdf'||blob.size<128||blob.size>localPdfLimit)throw Error('PDF unavailable');
  const [pdfjs,bytes]=await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'),blob.arrayBuffer()]);
  signal.throwIfAborted();
  const worker=new Worker(pdfWorkerUrl,{type:'module'});
  let port:InstanceType<typeof pdfjs.PDFWorker>|undefined;
  let task:ReturnType<typeof pdfjs.getDocument>|undefined;
  const canvases=new BoundedPdfCanvases();
  let closed=false;
  let rejectStopped:(reason:unknown)=>void=()=>{};
  const stopped=new Promise<never>((_,reject)=>{rejectStopped=reject;});
  const close=()=>{
    if(closed)return;
    closed=true;
    signal.removeEventListener('abort',close);
    rejectStopped(signal.reason??Error('PDF worker stopped'));
    canvases.clear();
    // An unresponsive parser must still lose its dedicated worker.
    void task?.destroy().catch(()=>{});
    port?.destroy();
    worker.terminate();
  };
  // Observe early setup failures even when construction throws before the race.
  void stopped.catch(()=>{});
  try{
    port=pdfjs.PDFWorker.create({port:worker,verbosity:pdfjs.VerbosityLevel.ERRORS});
    task=pdfjs.getDocument({
      data:new Uint8Array(bytes),worker:port,verbosity:pdfjs.VerbosityLevel.ERRORS,
      useWorkerFetch:false,BinaryDataFactory:BundledPdfResources,
      CanvasFactory:class{constructor(){return canvases;}},
      useSystemFonts:true,cMapUrl:'builtin/',cMapPacked:true,standardFontDataUrl:'builtin/',
      enableXfa:false,useWasm:false,disableWorkerRendering:true,disableRange:true,disableStream:true,disableAutoFetch:true,
      maxImageSize:16_000_000,canvasMaxAreaInBytes:32*1024*1024,
      isImageDecoderSupported:false,stopAtErrors:true,
    });
    signal.addEventListener('abort',close,{once:true});
    worker.addEventListener('error',close,{once:true});
    worker.addEventListener('messageerror',close,{once:true});
    const document=await Promise.race([task.promise,stopped]);
    if(!Number.isInteger(document.numPages)||document.numPages<1||document.numPages>20)throw Error('PDF page limit');
    signal.throwIfAborted();
    return {document,annotationMode:pdfjs.AnnotationMode.DISABLE,close};
  }catch(error){
    close();
    throw error;
  }
}
