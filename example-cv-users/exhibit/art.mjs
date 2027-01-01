// Fixed synthetic studio. The only inputs are a catalog number and a bounded
// display size. No uploads, person data, network URLs or private bucket reads.
import {Buffer} from 'node:buffer'
import {deflateSync} from 'node:zlib'
import {pngCRC} from '../lib/business/storage-png-validator.node.mjs'

export const catalog=Object.freeze({logo:'harbor-mark-1',cover:'harbor-dawn-1',product:'tidal-map-1',case:'garden-plan-1'})
const palette=[0xf8f3e5,0x164e49,0x317069,0x68958b,0xb4d3c3,0xe7b554,0xf5d7a2,0x42878e,0x235c6b,0xe0e9d8,0xfefff5]
function block(name,bytes){
 const out=Buffer.alloc(12+bytes.length)
 out.writeUInt32BE(bytes.length,0)
 out.write(name,4,4,'ascii');out.set(bytes,8)
 out.writeUInt32BE(pngCRC(out.subarray(4,-4)),out.length-4)
 return out
}
export function artwork(kind){
 if(!Object.hasOwn(catalog,kind))throw Error('SYNTHETIC_ONLY')
 const w=kind==='logo'?800:1280,h=kind==='logo'?800:kind==='cover'?720:840
 const pix=new Uint8Array(w*h)
 function span(y,x,b,c){if(y>=0&&y<h&&x<b)pix.fill(c,w*y+Math.min(w,Math.max(0,Math.round(x))),w*y+Math.max(0,Math.min(w,Math.round(b))))}
 function rect(x,y,width,height,c){for(let j=y;j<y+height;j++)span(j,x,x+width,c)}
 function disc(x,y,r,c){
  for(let j=-r;j<=r;j++){
   const d=Math.sqrt(r*r-j*j)
   span(y+j,x-d,x+d,c)
  }
 }
 function waves(start,count,dy,c){
  for(let k=0;k<count;k++)for(let x=0;x<w;x++){
   const y=start+k*dy+Math.round(Math.sin(x/123+k*.19)*42+Math.cos(x/67-k*.2)*17)
   rect(x,y,1,4,c)
  }
 }
 if(kind==='logo'){
  disc(400,400,369,1);disc(400,330,177,5)
  rect(40,400,720,102,1)
  for(let x=90;x<710;x++){
   const y=431+Math.round(30*Math.sin((x-90)/97))
   for(let i=0;i<3;i++)rect(x,y+57*i,1,24,0)
  }
 }else if(kind==='cover'){
  rect(0,0,w,410,9);disc(860,207,112,5)
  for(let x=0;x<w;x++){
   const y=Math.round(240+52*Math.sin(x/135)+21*Math.cos(x/63))
   rect(x,y,1,220,4)
   const z=Math.round(300+51*Math.sin(x/180-2)+26*Math.cos(x/76))
   rect(x,z,1,189,3)
  }
  rect(0,366,w,354,7)
  for(let i=0;i<23;i++){
   const r=22+(i*47)%133
   rect(862-r+(i*31)%61,386+i*14,2*r,5,i%3?6:4)
  }
  for(let x=0;x<420;x++)rect(x,Math.round(160+.56*x-21*Math.cos(x/50)),1,300-x/2,1)
  for(let i=0;i<105;i++)rect(i*61%1200,403+(i*43)%310,18+i*7%40,3,8)
  for(let i=0;i<133;i++)rect(556-i*.55,284+i,i*.55,1,10)
  rect(561,283,4,145,1);rect(488,426,113,13,1)
 }else if(kind==='product'){
  rect(70,68,1140,704,10);rect(70,68,1140,75,1)
  for(let i=0;i<3;i++)disc(110+i*29,105,7,4)
  rect(112,196,297,524,9)
  for(let i=0;i<6;i++)rect(145,222+i*80,148+(i*19)%82,14,i?3:1)
  for(let i=0;i<5;i++)rect(482,244+i*98,660,2,4)
  for(let i=0;i<18;i++){
   const s=150+(i*73)%191
   rect(495+i*36,632-s,23,s,i===15?5:3)
  }
  for(let i=0;i<654;i++)rect(484+i,Math.round(466-i*.25-66*Math.sin(i/65)),1,7,1)
  disc(1137,Math.round(466-653*.25-66*Math.sin(653/65)),14,5)
 }else{
  rect(0,0,w,h,9);waves(0,37,24,4)
  for(let i=0;i<w;i++)rect(i,Math.round(347+85*Math.sin(i/184)),1,164,7)
  for(let i=0;i<69;i++){
   const x=i*257%w,y=i%2?i*17%230:602+i*99%245
   disc(x,y,34+i%31,2+i%3)
  }
  rect(527,69,209,671,0);rect(543,84,177,641,6)
  for(let i=0;i<41;i++)rect(543,92+i*15,177,3,0)
  disc(630,433,122,0);disc(630,433,98,5);disc(630,433,74,1)
  disc(630,433,58,3)
 }
 const ihdr=Buffer.alloc(13)
 ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2
 const raw=Buffer.alloc((3*w+1)*h)
 for(let i=0;i<pix.length;i++){
  const c=palette[pix[i]],pos=3*i+Math.floor(i/w)+1
  raw[pos]=c>>16;raw[pos+1]=c>>8;raw[pos+2]=c
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),block('IHDR',ihdr),block('IDAT',deflateSync(raw,{level:6})),block('IEND',Buffer.alloc(0))])
}
