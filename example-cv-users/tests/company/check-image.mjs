import assert from 'node:assert/strict';
import sharp from 'sharp';

// Independent decoder. Compare all pixels, not the zlib bitstream (workerd
// and Node need not produce the same encoding).
export async function checkImage(response,original,width=96,height=96,expected=original){
 assert.equal(response.status,200);
 assert.equal(response.headers.get('content-type'),'image/png');
 for(const key of ['cache-control','cdn-cache-control','cloudflare-cdn-cache-control'])
  assert.match(response.headers.get(key),/no-store/);
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.notDeepEqual(bytes,original,'private PNG was returned verbatim');
 const {data,info}=await sharp(bytes).raw().toBuffer({resolveWithObject:true});
 assert.deepEqual([info.width,info.height,info.channels],[width,height,3]);
 const pixels=await sharp(expected).flatten({background:'white'}).removeAlpha().raw().toBuffer();
 assert.deepEqual(data,pixels);
 return bytes;
}

// Two exact solid halves aligned with the list scale. A fully transparent
// right half carries nonwhite source RGB which must not survive compositing.
export async function poster(width,height){
 const raw=Buffer.alloc(width*height*4);
 for(let offset=0;offset<raw.length;offset+=4){
  raw[offset]=30;raw[offset+1]=90;raw[offset+2]=155;
  raw[offset+3]=offset/4%width<width/2?255:0;
 }
 const png=await sharp(raw,{raw:{width,height,channels:4}}).png({compressionLevel:5}).toBuffer();
 const parts=[png.subarray(0,8)];
 for(let i=8;i<png.length;){
  const end=i+12+png.readUInt32BE(i);
  if(['IHDR','IDAT','IEND'].includes(png.toString('ascii',i+4,i+8)))parts.push(png.subarray(i,end));
  i=end;
 }
 return Buffer.concat(parts);
}
