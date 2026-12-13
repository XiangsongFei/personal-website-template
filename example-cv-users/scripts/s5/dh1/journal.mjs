import {open,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {canonical} from '../../j2/directory.mjs';
import {requireScope as check,validId} from '../pair/window.mjs';

// Pre-created private run directory. No truncation, in-memory counter or
// retry after unknown outcome. An empty/partial record also consumes a slot.
export async function reservations(scope,root){
  const info=await lstat(root);
  check(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o077)===0&&
    await realpath(root)===root&&validId(scope.windowId)&&root.endsWith('/'+scope.windowId));
  async function record(key,body,signal){
    signal.throwIfAborted();
    scope.live();
    const now=await lstat(root);
    check(now.dev===info.dev&&now.ino===info.ino&&now.uid===info.uid&&now.mode===info.mode);
    const file=await open(join(root,key+'.json'),'wx',0o600);
    try{
      await file.writeFile(canonical({target:scope.target,windowId:scope.windowId,workerVersion:scope.workerVersion,
        at:Date.now(),body})+'\n');
      await file.sync();
    }finally{await file.close();}
    const dir=await open(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{await dir.sync();}finally{await dir.close();}
    signal.throwIfAborted();
    scope.live();
    return true;
  }
  async function prior(key){
    const fd=await open(join(root,key+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const stat=await fd.stat();
      check(stat.isFile()&&stat.uid===info.uid&&(stat.mode&0o077)===0&&stat.size<=8192);
      const row=JSON.parse(await fd.readFile('utf8'));
      check(row.target===scope.target&&row.windowId===scope.windowId&&row.workerVersion===scope.workerVersion);
      return row.body;
    }finally{await fd.close();}
  }
  async function step(kind,data,signal){
    check(data.windowId===scope.windowId&&[1,2,3,4,5].includes(data.step));
    if(kind==='release'&&data.step>1){
      const done=await prior('done-'+(data.step-1));
      check(done.step===data.step-1&&validId(done.eventId));
    }
    if(kind==='event'){
      const release=await prior('release-'+data.step);
      check(release.command.requestId===data.requestId&&release.siteId===data.siteId&&
        canonical(release.command)===canonical(data.command));
    }
    if(kind==='done'){
      const event=await prior('event-'+data.step);
      check(event.eventId===data.eventId&&event.digest===data.digest&&event.requestId===data.requestId);
    }
    return record(kind+'-'+data.step,data,signal);
  }
  return Object.freeze({
    setup(site,call,signal){
      check(scope.select(site.siteId)===site&&call.args.requestId===site.requestId);
      return record('setup-'+site.slot,{siteId:site.siteId,requestId:site.requestId,fingerprint:site.fingerprint},signal);
    },
    image(intent,signal){
      const {slot}=scope.select(intent.siteId);
      check(['avatar','image'].includes(intent.kind)&&(intent.edition===1||(slot===1&&intent.edition===2)));
      return record(['image',slot,intent.edition,intent.kind].join('-'),intent,signal);
    },
    release:(data,signal)=>step('release',data,signal),
    event:(data,signal)=>step('event',data,signal),
    done:(data,signal)=>step('done',data,signal),
  });
}
