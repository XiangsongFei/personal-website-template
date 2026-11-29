import {validLocalDimensions,type LocalImageMime} from './local-file-contract.ts';

type Dimensions={width:number;height:number};
type ImageStructure=Dimensions&{orientation?:number;source?:BlobPart[];png?:{segments:BlobPart[];strides:readonly number[]}};
const pngSignature=[137,80,78,71,13,10,26,10];
const pngDepths:Record<number,readonly number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
const channels:Record<number,number>={0:1,2:3,3:1,4:2,6:4};
const pngKeep=new Set(['PLTE','tRNS','sRGB','gAMA','cHRM','pHYs']);
const adam7=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
const fourcc=(bytes:Uint8Array,offset:number)=>String.fromCharCode(...bytes.subarray(offset,offset+4));

function hasExifPrefix(bytes:Uint8Array,offset:number,end:number){
  return end-offset>=6&&fourcc(bytes,offset)==='Exif'&&bytes[offset+4]===0&&bytes[offset+5]===0;
}

export function exifOrientation(bytes:Uint8Array,start:number,end:number){
  if(hasExifPrefix(bytes,start,end))start+=6;
  if(end-start<8)return;
  const tiff=new DataView(bytes.buffer,bytes.byteOffset+start,end-start);
  const order=tiff.getUint16(0),little=order===0x4949;
  if(!little&&order!==0x4d4d||tiff.getUint16(2,little)!==42)return;
  const index=tiff.getUint32(4,little);
  if(index<8||index+2>tiff.byteLength)return;
  const entries=tiff.getUint16(index,little);
  if(entries>1024||index+2+12*entries>tiff.byteLength)return;
  for(let offset=index+2;offset<index+2+12*entries;offset+=12){
    if(tiff.getUint16(offset,little)!==0x0112||tiff.getUint16(offset+2,little)!==3||
      tiff.getUint32(offset+4,little)!==1)continue;
    const value=tiff.getUint16(offset+8,little);
    if(value>=1&&value<=8)return value;
  }
}

const crcTable=Uint32Array.from({length:256},(_,index)=>{
  for(let bit=0;bit<8;bit++)index=(index&1?0xedb88320:0)^(index>>>1);
  return index;
});
function crc(bytes:Uint8Array){
  let value=0xffffffff;
  for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);
  return (value^0xffffffff)>>>0;
}

function inspectPng(bytes:Uint8Array,data:DataView,dimensionsRejected:()=>undefined):ImageStructure|undefined{
  if(bytes.length<45||!pngSignature.every((value,index)=>bytes[index]===value))return;
  const chunks:BlobPart[]=[bytes.slice(0,8)];
  const segments:BlobPart[]=[];
  let width=0,height=0,bits=0,interlaced=false,idatEnded=false,orientation:number|undefined;
  for(let start=8,count=0;start+12<=bytes.length&&++count<=4096;){
    const size=data.getUint32(start),pos=start+8,end=pos+size;
    const name=fourcc(bytes,start+4);
    if(end+4>bytes.length||!/^[A-Za-z]{4}$/u.test(name)||
      crc(bytes.subarray(start+4,end))!==data.getUint32(end))return;
    if(count===1&&name!=='IHDR')return;
    if(name==='IHDR'){
      if(count!==1||size!==13)return;
      width=data.getUint32(pos); height=data.getUint32(pos+4);
      const depth=bytes[pos+8],color=bytes[pos+9],interlace=bytes[pos+12];
      if(!validLocalDimensions(width,height))return dimensionsRejected();
      if(!pngDepths[color]?.includes(depth)||
        bytes[pos+10]!==0||bytes[pos+11]!==0||interlace>1)return;
      bits=depth*channels[color]; interlaced=interlace===1;
      chunks.push(bytes.slice(start,end+4));
    }else if(name==='IDAT'){
      if(idatEnded)return;
      const chunk=bytes.slice(start,end+4);
      chunks.push(chunk);
      segments.push(chunk.subarray(8,8+size));
    }else if(name==='IEND'){
      if(size!==0||!segments.length||end+4!==bytes.length)return;
      const strides:number[]=[];
      for(const [x,y,dx,dy] of interlaced?adam7:[[0,0,1,1]]){
        const w=Math.ceil((width-x)/dx), h=Math.ceil((height-y)/dy);
        if(w<=0||h<=0)continue;
        const stride=Math.ceil(w*bits/8)+1;
        for(let row=0;row<h;row++)strides.push(stride);
      }
      chunks.push(bytes.slice(start,end+4));
      return {width,height,orientation,source:chunks,png:{segments,strides}};
    }else{
      if(name==='acTL'||name==='fcTL'||name==='fdAT'||(name[0]===name[0].toUpperCase()&&name!=='PLTE'))return;
      if(segments.length)idatEnded=true;
      // Keep display metadata only, so compressed text and profiles never reach the decoder.
      if(name==='eXIf')orientation??=exifOrientation(bytes,pos,end);
      if(pngKeep.has(name))chunks.push(bytes.slice(start,end+4));
    }
    start=end+4;
  }
}

function inspectJpeg(bytes:Uint8Array,data:DataView,dimensionsRejected:()=>undefined):ImageStructure|undefined{
  if(bytes.length<20||data.getUint16(0)!==0xffd8)return;
  let width=0,height=0,scans=0,keep=0,orientation:number|undefined;
  const source:BlobPart[]=[];
  for(let pos=2,count=0;pos+1<bytes.length&&++count<=4096;){
    const segment=pos;
    if(bytes[pos++]!==0xff)return;
    while(bytes[pos]===0xff)pos++;
    const marker=bytes[pos++];
    if(marker===0xd9){
      if(pos!==bytes.length||!scans||!width)return;
      if(source.length)source.push(bytes.slice(keep));
      return {width,height,orientation,source:source.length?source:undefined};
    }
    if(pos+2>bytes.length||marker<=0x01||(marker>=0xd0&&marker<=0xd8)||marker===0xdc)return;
    const size=data.getUint16(pos);
    if(size<2||pos+size>bytes.length)return;
    if(marker===0xe1&&hasExifPrefix(bytes,pos+2,pos+size)){
      orientation??=exifOrientation(bytes,pos+2,pos+size);
      source.push(bytes.slice(keep,segment));
      keep=pos+size;
    }
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
      if(width||marker>0xc2||size<8)return;
      height=data.getUint16(pos+3); width=data.getUint16(pos+5);
      if(!validLocalDimensions(width,height))return dimensionsRejected();
    }
    pos+=size;
    if(marker!==0xda)continue;
    if(!width||++scans>256)return;
    // Entropy bytes may escape 0xff or contain restart markers. Everything
    // else must be a subsequent segment, scan, or the final EOI marker.
    const start=pos;
    while(pos+1<bytes.length){
      if(bytes[pos++]!==0xff)continue;
      const next=bytes[pos];
      if(next===0||next>=0xd0&&next<=0xd7){pos++;continue;}
      pos--;
      break;
    }
    if(pos===start)return;
  }
}

function inspectWebp(bytes:Uint8Array,data:DataView,dimensionsRejected:()=>undefined):ImageStructure|undefined{
  if(bytes.length<26||fourcc(bytes,0)!=='RIFF'||fourcc(bytes,8)!=='WEBP'||data.getUint32(4,true)+8!==bytes.length)return;
  let frame:Dimensions|undefined,canvas:Dimensions|undefined,count=0,pos=12,orientation:number|undefined;
  const retained:{start:number;end:number}[]=[];
  let removed=0;
  const u24=(offset:number)=>bytes[offset]+256*bytes[offset+1]+65536*bytes[offset+2];
  for(;pos+8<=bytes.length&&++count<=4096;){
    const name=fourcc(bytes,pos),size=data.getUint32(pos+4,true),body=pos+8,end=body+size;
    if(end+(size%2)>bytes.length||name==='ANIM'||name==='ANMF')return;
    if(name==='VP8X'){
      if(pos!==12||size!==10||(bytes[body]&2)!==0)return;
      canvas={width:u24(body+4)+1,height:u24(body+7)+1};
      if(!validLocalDimensions(canvas.width,canvas.height))return dimensionsRejected();
    }else if(name==='VP8 '||name==='VP8L'){
      if(frame)return;
      if(name==='VP8 '){
        if(size<10||(bytes[body]&1)!==0||u24(body+3)!==0x2a019d)return;
        frame={width:data.getUint16(body+6,true)&0x3fff,height:data.getUint16(body+8,true)&0x3fff};
      }else{
        if(size<5||bytes[body]!==0x2f)return;
        const info=data.getUint32(body+1,true);
        if(info>>>29)return;
        frame={width:(info&0x3fff)+1,height:((info>>>14)&0x3fff)+1};
      }
      if(!validLocalDimensions(frame.width,frame.height))return dimensionsRejected();
    }
    const next=end+(size%2);
    if(name==='EXIF'){
      orientation??=exifOrientation(bytes,body,end);
      removed+=next-pos;
    }else retained.push({start:pos,end:next});
    pos=next;
  }
  if(pos!==bytes.length||!frame||canvas&&(canvas.width!==frame.width||canvas.height!==frame.height))return;
  if(!removed)return frame;
  const fileHeader=bytes.slice(0,12);
  new DataView(fileHeader.buffer).setUint32(4,bytes.length-8-removed,true);
  const source:BlobPart[]=[fileHeader];
  for(const {start,end} of retained){
    const chunk=bytes.slice(start,end);
    if(start===12&&canvas)chunk[8]&=~0x08;
    source.push(chunk);
  }
  return {...frame,orientation,source};
}

export function inspectLocalImage(bytes:Uint8Array,mime:LocalImageMime,dimensionsRejected:()=>undefined=()=>undefined){
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(mime==='image/png')return inspectPng(bytes,data,dimensionsRejected);
  if(mime==='image/jpeg')return inspectJpeg(bytes,data,dimensionsRejected);
  return inspectWebp(bytes,data,dimensionsRejected);
}
