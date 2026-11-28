import {createHash} from 'node:crypto';
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

export function previewBuildSHA(){
  const hash=createHash('sha256');
  for(const name of readdirSync('dist',{recursive:true}).sort()){
    const file=join('dist',name);
    if(!statSync(file).isFile())continue;
    const digest=createHash('sha256').update(readFileSync(file)).digest('hex');
    hash.update(JSON.stringify([name,digest])+'\n');
  }
  return hash.digest('hex');
}
