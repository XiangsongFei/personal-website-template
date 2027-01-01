// Server-side transform only, called for a pinned, explicitly selected PNG.
// No external encoder, browser-provided variants, signed URL or raw fallback.
import {Buffer}from'node:buffer'
import {deflateSync}from'node:zlib'
import {pngCRC}from'../business/storage-png-validator.node.mjs'
import {sha256}from'../business/protocol.mjs'
import {photoLimitBytes}from'./contract.ts'
import {personalKey}from'./gallery-pilots.mjs'

const signature=Buffer.from([137,80,78,71,13,10,26,10])
function check(ok){if(!ok)throw Error('PHOTO_DERIVATION')}
function chunk(type,bytes){
 const out=Buffer.alloc(12+bytes.length)
 out.writeUInt32BE(bytes.length,0);out.write(type,4,4,'ascii');out.set(bytes,8)
 out.writeUInt32BE(pngCRC(out.subarray(4,-4)),8+bytes.length)
 return out
}
function paeth(a,b,c){
 const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c)
 return da<=db&&da<=dc?a:db<=dc?b:c
}
// Bound the actual output, not an implementation-dependent zlib work buffer.
// In workerd inflateSync rejects some valid files at the exact decoded length.
async function unpack(bytes,length){
 let offset=0,written=0
 const stream=new ReadableStream({pull(controller){
  if(offset===bytes.length){controller.close();return}
  const end=Math.min(offset+4096,bytes.length)
  controller.enqueue(bytes.subarray(offset,end));offset=end
 }})
 const reader=stream.pipeThrough(new DecompressionStream('deflate')).getReader()
 const raw=Buffer.alloc(length)
 try{
  for(;;){
   const {value,done}=await reader.read()
   if(done)break
   check(written+value.length<=length)
   raw.set(value,written);written+=value.length
  }
 }finally{await reader.cancel()}
 check(written===length)
 return raw
}
async function decode(input){
 check(input.length>=45&&input.subarray(0,8).equals(signature))
 const w=input.readUInt32BE(16),h=input.readUInt32BE(20),n=({0:1,2:3,4:2,6:4})[input[25]]
 check(w>0&&h>0&&w*h<=2000000&&w<=8192&&h<=8192&&n&&input[24]===8&&!input[26]&&!input[27]&&!input[28])
 const parts=[]
 let count=0,ended=false
 for(let pos=8;pos<input.length;){
  const size=input.readUInt32BE(pos),end=pos+8+size,type=input.toString('ascii',pos+4,pos+8)
  check(++count<=256&&end+4<=input.length&&input.readUInt32BE(end)===pngCRC(input.subarray(pos+4,end)))
  if(pos===8)check(type==='IHDR'&&size===13)
  else if(type==='IDAT'&&size>0)parts.push(input.subarray(pos+8,end))
  else{check(type==='IEND'&&!size&&end+4===input.length);ended=true}
  pos=end+4
 }
 check(ended&&parts.length)
 const stride=w*n+1,raw=await unpack(Buffer.concat(parts),stride*h)
 check(raw.length===stride*h)
 for(let row=0;row<h;row++){
  const start=row*stride,filter=raw[start]
  check(filter<=4)
  if(!filter)continue
  for(let i=start+1;i<start+stride;i++){
   const a=i>start+n?raw[i-n]:0,b=row?raw[i-stride]:0,c=row&&i>start+n?raw[i-stride-n]:0
   raw[i]+=filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth(a,b,c)
  }
 }
 return {w,h,n,raw,stride}
}
function render({w,h,n,raw,stride},tier){
 const scale=Math.min(1,(tier==='thumb'?640:1600)/Math.max(w,h))
 const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale))
 const line=width*3+1,out=Buffer.alloc(line*height)
 // Area average onto white, so even fully transparent pixels carry no hidden colour.
 for(let y=0;y<height;y++){
  const from=Math.floor(y*h/height),to=Math.floor((y+1)*h/height)
  let pos=y*line;out[pos++]=1
  let pr=0,pg=0,pb=0
  for(let x=0;x<width;x++){
   const left=Math.floor(x*w/width),right=Math.floor((x+1)*w/width)
   let r=0,g=0,b=0
   for(let v=from;v<to;v++)for(let u=left;u<right;u++){
    const p=v*stride+1+u*n,alpha=n%2?255:raw[p+n-1]
    r+=(255-raw[p])*alpha;g+=(255-raw[n>2?p+1:p])*alpha;b+=(255-raw[n>2?p+2:p])*alpha
   }
   const k=255*(right-left)*(to-from)
   r=255-Math.round(r/k);g=255-Math.round(g/k);b=255-Math.round(b/k)
   out[pos++]=r-pr;out[pos++]=g-pg;out[pos++]=b-pb;pr=r;pg=g;pb=b
  }
 }
 const header=Buffer.alloc(13)
 header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2
 const data=deflateSync(out,{level:3})
 return Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',data.subarray(0,3)),
  chunk('IDAT',data.subarray(3)),chunk('IEND',Buffer.alloc(0))])
}
// Pure, single-tier transform for callers which already checked the asset,
// grant and publication. Never return source bytes or touch personal storage.
export async function deriveAuthorizedPNG(input,tier){
 check(input instanceof Uint8Array&&input.byteLength>0&&input.byteLength<=524288&&
   (tier==='thumb'||tier==='detail'))
 const source=Buffer.from(input)
 const bytes=render(await decode(source),tier)
 check(!bytes.equals(source)&&bytes.length<=(tier==='thumb'?1300000:6100000))
 return new Uint8Array(bytes)
}

export async function derivePersonal(bucket,profile,kind,input,digest){
 check(profile.enabled&&Date.now()<profile.expiresAt&&['avatar','image'].includes(kind)&&
  input.byteLength<=photoLimitBytes(kind,'png-v2')&&await sha256(input)===digest)
 const decoded=await decode(Buffer.from(input))
 const result={sha256:digest,size:input.byteLength,epoch:profile.epoch,manifest:profile.manifest,kind}
 for(const tier of kind==='avatar'?['thumb']:['thumb','detail']){
  const bytes=render(decoded,tier),hash=await sha256(bytes)
  check(hash!==digest&&bytes.length<=(tier==='thumb'?1300000:6100000))
  const key=personalKey(profile,hash)
  await bucket.put(key,new Uint8Array(bytes),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'image/png',cacheControl:'private, no-store'}})
  const verified=await bucket.get(key)
  check(verified?.size===bytes.length&&await sha256(await verified.arrayBuffer())===hash)
  result[tier]=hash
 }
 return result
}
