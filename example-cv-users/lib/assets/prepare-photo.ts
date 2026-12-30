import {pngLimit,filename} from './contract';
import {inspectLocalImage} from './local-image-structure';

export const photoAccept='image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';
export const photoLimit=(kind:'avatar'|'image')=>(kind==='avatar'?10:15)*1024*1024;

// Canvas encoders can include colour and density chunks. Only emit the
// non-interlaced 8-bit subset accepted by the existing private PNG service.
async function encode(canvas:HTMLCanvasElement){
 const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(v=>v?ok(v):fail(Error('ENCODE')),'image/png'));
 if(blob.size>pngLimit+16384)return;
 const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
 const chunks=[bytes.slice(0,8)];
 for(let p=8;p<bytes.length;){
  const end=p+12+view.getUint32(p);
  const tag=String.fromCharCode(...bytes.slice(p+4,p+8));
  if(end>bytes.length)throw Error('ENCODE');
  if(tag==='IHDR'&&(bytes[p+16]!==8||![2,6].includes(bytes[p+17])||bytes[p+20]!==0))throw Error('ENCODE');
  if(['IHDR','IDAT','IEND'].includes(tag))chunks.push(bytes.slice(p,end));
  p=end;
 }
 const clean=new Blob(chunks,{type:'image/png'});
 if(clean.size<=pngLimit)return clean;
}

export async function preparePhoto(file:File,kind:'avatar'|'image',signal:AbortSignal){
 if(!file.size||file.size>photoLimit(kind))throw Error('SIZE');
 const bytes=new Uint8Array(await file.arrayBuffer());
 signal.throwIfAborted();
 const tag=(i:number)=>String.fromCharCode(...bytes.slice(i,i+4));
 const heif=tag(4)==='ftyp'&&['heic','heix','mif1','hevc','heis'].includes(tag(8));
 const mime=tag(1)==='PNG\r'?'image/png':bytes[0]===255&&bytes[1]===216?'image/jpeg':
  tag(0)==='RIFF'&&tag(8)==='WEBP'?'image/webp':null;
 if(!heif){
  if(!mime)throw Error('FORMAT');
  const info=inspectLocalImage(bytes,mime,()=>{throw Error('DIMENSIONS');});
  if(!info)throw Error('FORMAT');
 }
 const url=URL.createObjectURL(file),src=new Image();
 try{
  src.src=url;
  try{await src.decode();}catch{throw Error(heif?'HEIF':'FORMAT');}
  signal.throwIfAborted();
  // The browser applies embedded EXIF orientation once, before drawing.
  const w=src.naturalWidth,h=src.naturalHeight;
  if(!w||!h||w*h>24000000||Math.max(w,h)>8192)throw Error('DIMENSIONS');
  // Keep the byte identity of an already verified, metadata-free PNG.
  if(mime==='image/png'&&file.type===mime&&file.name.toLowerCase().endsWith('.png')&&filename(file.name)&&
    file.size<=pngLimit&&w*h<=2000000&&bytes[24]===8&&bytes[28]===0&&[0,2,4,6].includes(bytes[25])){
   const view=new DataView(bytes.buffer);
   let start=8,count=0;
   while(start+12<=bytes.length&&++count<=256&&['IHDR','IDAT','IEND'].includes(tag(start+4))){
    const type=tag(start+4);
    start+=12+view.getUint32(start);
    if(type==='IEND'&&start===bytes.length)return file;
   }
  }
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('ENCODE');
  const preferred=kind==='avatar'?640:1280;
  let size=Math.min(preferred,Math.max(w,h));
  while(size>=100||size===Math.max(w,h)){
   signal.throwIfAborted();
   const scale=size/Math.max(w,h);
   canvas.width=Math.max(1,Math.round(w*scale));
   canvas.height=Math.max(1,Math.round(h*scale));
   ctx.imageSmoothingQuality='high';ctx.drawImage(src,0,0,canvas.width,canvas.height);
   for(const bits of [8,5,4]){
    signal.throwIfAborted();
    if(bits<8){
     const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
     const unit=255/((1<<bits)-1);
     for(let i=0;i<frame.data.length;i++)if(i%4!==3)frame.data[i]=Math.round(frame.data[i]/unit)*unit;
     ctx.putImageData(frame,0,0);
    }
    const output=await encode(canvas);
    signal.throwIfAborted();
    if(output){
     const name=filename(file.name.replace(/\.[^.]*$/u,'')+'.png')??'photo.png';
     return new File([output],name,{type:'image/png'});
    }
   }
   size=Math.floor(size*.8);
  }
  throw Error('ENCODE');
 }finally{URL.revokeObjectURL(url);}
}
