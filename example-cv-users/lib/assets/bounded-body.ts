import {deny} from '../business/protocol.mjs';

export async function boundedBytes(body:ReadableStream<Uint8Array>|null,limit:number){
  if(!body)return deny('INVALID_CONTENT',400) as never;
  const reader=body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>limit)return deny('FILE_TOO_LARGE',413) as never;
      chunks.push(value);
    }
  }finally{
    await reader.cancel().catch(()=>{});
  }
  if(!size)return deny('INVALID_CONTENT',400) as never;
  const bytes=new Uint8Array(size);
  let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
}
