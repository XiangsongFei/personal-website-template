import {isPdf, pngLimit, type AssetKind} from './contract.ts';

const signature=[137,80,78,71,13,10,26,10];
const channels:Record<number,number>={0:1,2:3,4:2,6:4};
const crcTable=Uint32Array.from({length:256},(_,index)=>{
  for(let bit=0;bit<8;bit++)index=(index&1?0xedb88320:0)^(index>>>1);
  return index;
});
function crc(bytes:Uint8Array){
  let value=0xffffffff;
  for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);
  return (value^0xffffffff)>>>0;
}

async function checkPng(bytes:Uint8Array,signal:AbortSignal){
  if(bytes.length<45||bytes.length>pngLimit||!signature.every((value,i)=>bytes[i]===value))return false;
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const chunks:BlobPart[]=[];
  let rowSize=0, height=0, expected=0, final=false;
  for(let start=8,count=0;start<bytes.length;){
    if(++count>256||start+12>bytes.length)return false;
    const size=data.getUint32(start),end=start+8+size;
    if(end+4>bytes.length||crc(bytes.subarray(start+4,end))!==data.getUint32(end))return false;
    const type=data.getUint32(start+4),pos=start+8;
    if(type===0x49484452){ // IHDR
      if(start!==8||size!==13)return false;
      const width=data.getUint32(pos);
      height=data.getUint32(pos+4);
      const stride=channels[bytes[pos+9]];
      if(!width||!height||width*height>2_000_000||bytes[pos+8]!==8||!stride||
        bytes[pos+10]||bytes[pos+11]||bytes[pos+12])return false;
      rowSize=width*stride+1;
      expected=rowSize*height;
      if(expected>10*1024*1024)return false;
    }else if(type===0x49444154){ // IDAT
      if(!rowSize||!size)return false;
      chunks.push(bytes.slice(pos,end));
    }else if(type===0x49454e44){ // IEND
      if(!chunks.length||size||end+4!==bytes.length)return false;
      final=true;
    }else return false;
    start=end+4;
  }
  if(!final)return false;

  const reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  let decoded=0;
  try{
    while(!signal.aborted){
      const {value,done}=await reader.read();
      if(done)return !signal.aborted&&decoded===expected;
      if(decoded+value.length>expected)return false;
      for(let i=(rowSize-decoded%rowSize)%rowSize;i<value.length;i+=rowSize)if(value[i]>4)return false;
      decoded+=value.length;
    }
    return false;
  }finally{signal.removeEventListener('abort',cancel);cancel();}
}

export async function checkExperienceFile(kind:AssetKind,file:File,signal:AbortSignal){
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(signal.aborted)return false;
  if(!isPdf(kind))return checkPng(bytes,signal);
  const {validateStaticPdf}=await import('./static-pdf.mjs');
  if(signal.aborted)return false;
  await validateStaticPdf(bytes,(value:Uint8Array)=>new TextDecoder('latin1').decode(value),
    ()=>{throw Error('Invalid local PDF');});
  return !signal.aborted;
}
