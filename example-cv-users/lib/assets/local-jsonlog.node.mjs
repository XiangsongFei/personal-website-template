import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {deny} from '../business/protocol.mjs';

const maxBytes=8*1024*1024;

// A partially written last line has no evidentiary value. Read only the
// pinned local log and disregard records for unrelated request IDs.
export async function matchingLogEntries(path,traceId,predicate){
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const {size}=await handle.stat();
    if(size>maxBytes)deny('NATIVE_STORAGE_UNPROVEN',503);
    const bytes=Buffer.alloc(size);
    const {bytesRead}=await handle.read(bytes,0,size,0);
    const entries=[];
    const lines=bytes.subarray(0,bytesRead).toString('utf8').split('\n');
    lines.pop();
    for(const line of lines){
      if(!line.includes(traceId))continue;
      const entry=JSON.parse(line);
      if(predicate(entry))entries.push(entry);
    }
    return entries;
  }finally{await handle.close();}
}
