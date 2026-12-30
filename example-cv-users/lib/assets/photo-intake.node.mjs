import {createHash} from 'node:crypto';
import {validateBoundedPNG} from '../business/storage-png-validator.node.mjs';
import {photoLimitBytes} from './contract.ts';

// Called after the owner, site and upload permission have been established.
// Only the trusted service chooses the profile. No request header can opt in.
export async function inspectPhoto(stream,kind,profile,signal){
  if(!['image','avatar'].includes(kind)||profile!=='png-v2'||!stream)throw Error('PHOTO_PROFILE');
  const limit=photoLimitBytes(kind,profile);
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(12000)]);
  deadline.throwIfAborted();
  const reader=stream.getReader();
  const abort=()=>reader.cancel(deadline.reason).catch(error=>console.warn('Photo stream cancellation',error.name));
  deadline.addEventListener('abort',abort,{once:true});
  const data=Buffer.alloc(limit);
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      deadline.throwIfAborted();
      if(done)break;
      if(!(value instanceof Uint8Array)||value.length>limit-size)throw Error('PHOTO_SIZE');
      data.set(value,size);
      size+=value.length;
    }
  }finally{
    deadline.removeEventListener('abort',abort);
    await reader.cancel();
    reader.releaseLock();
  }
  const bytes=data.subarray(0,size);
  const info=validateBoundedPNG(bytes,{mime_type:'image/png',maxPixels:2000000});
  if(!info.valid)throw Error('PHOTO_CONTENT');
  deadline.throwIfAborted();
  return {bytes,kind,size,width:info.width,height:info.height,sha256:createHash('sha256').update(bytes).digest('hex')};
}
