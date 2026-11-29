import {localImageLimit} from './local-file-contract.ts';

const stillBrands=new Set(['heic','heix','mif1']);
const sequenceBrands=new Set(['hevc','hevx','hevm','hevs','msf1','heis','heim','hevi','hevd']);
const allowedBoxes=new Set(['ftyp','meta','mdat','free','skip','wide','uuid']);

export function checkHeifContainer(bytes:Uint8Array):'still'|'unsupported'|undefined{
  if(bytes.length<24||bytes.length>localImageLimit)return;
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const fourcc=(offset:number)=>String.fromCharCode(...bytes.subarray(offset,offset+4));
  let hasMeta=false;
  for(let offset=0,count=0;offset<bytes.length;){
    if(++count>128||bytes.length-offset<8)return;
    const type=fourcc(offset+4), compactSize=data.getUint32(offset);
    let size=compactSize,header=8;
    if(compactSize===1){
      if(bytes.length-offset<16||data.getUint32(offset+8)!==0)return;
      size=data.getUint32(offset+12);
      header=16;
    }else if(compactSize===0)size=bytes.length-offset;
    if(size<header||size>bytes.length-offset)return;
    const start=offset+header,end=offset+size;
    if(count===1){
      if(type!=='ftyp'||size-header<8||size-header>128||(size-header)%4!==0)return;
      const major=fourcc(start),brands=[major];
      for(let pos=start+8;pos<end;pos+=4)brands.push(fourcc(pos));
      if(brands.some(b=>sequenceBrands.has(b)))return 'unsupported';
      if(!stillBrands.has(major))return 'unsupported';
    }else if(type==='ftyp')return;
    if(type==='moov'||type==='moof')return 'unsupported';
    if(!allowedBoxes.has(type))return 'unsupported';
    if(type==='meta'){
      if(hasMeta||size-header<12)return;
      hasMeta=true;
    }
    offset=end;
  }
  if(hasMeta)return 'still';
}
