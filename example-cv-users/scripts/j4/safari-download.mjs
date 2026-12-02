import assert from 'node:assert/strict';
import {lstatSync,readdirSync,readFileSync,realpathSync,unlinkSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {sha256} from '../j1-a/inputs.mjs';

export function verifySafariDownloadDirectory(directory){
  const info=lstatSync(directory);
  assert.ok(isAbsolute(directory)&&realpathSync(directory)===directory&&info.isDirectory()&&
    info.uid===process.getuid()&&!(info.mode&0o077),'J4_SAFARI_DOWNLOAD_PRIVATE_DIRECTORY');
  assert.deepEqual(readdirSync(directory),[],'J4_SAFARI_DOWNLOAD_DIRECTORY_NOT_EMPTY');
}

export async function observeJ4SafariDownload(directory,{name,size,expected,lapse=10_000}){
  assert.match(name,/^[a-zA-Z0-9][a-zA-Z0-9._-]*[.]pdf$/,'J4_SAFARI_DOWNLOAD_NAME');
  const path=join(directory,name);
  function observe(){
    try{
      const info=lstatSync(path);
      assert.ok(info.isFile()&&info.uid===process.getuid()&&info.nlink===1,'J4_SAFARI_DOWNLOAD_FILE');
      return info;
    }catch(error){
      if(error.code!=='ENOENT')throw error;
    }
  }
  const deadline=performance.now()+lapse;
  try{
    do{
      if(observe()?.size===size&&!readdirSync(directory).includes(name+'.download')){
        const bytes=readFileSync(path);
        assert.equal(bytes.length,size,'J4_SAFARI_SYSTEM_BYTES');
        assert.equal(sha256(bytes),expected,'J4_SAFARI_SYSTEM_SHA');
        return {name,size,sha256:expected,method:'native-Safari-system-file'};
      }
      await wait(150);
    }while(performance.now()<deadline);
    throw Error('J4_SAFARI_SYSTEM_DOWNLOAD_MISSING');
  }finally{
    if(observe())unlinkSync(path);
  }
}
