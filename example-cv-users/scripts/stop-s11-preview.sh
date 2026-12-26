#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --input-type=module <<'JS'
import {readFileSync,realpathSync,existsSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
const file='.runtime/s11-preview.json';
const {pid,port,start}=JSON.parse(readFileSync(file));
const path='/proc/'+pid;
if(!Number.isInteger(pid)||pid<2||realpathSync(path+'/cwd')!==process.cwd()||
 readFileSync(path+'/cmdline','utf8')!==['node','scripts/s11/preview.mjs',port,''].join('\0')||
 readFileSync(path+'/stat','utf8').split(' ')[21]!==start)throw Error('Refusing unrelated process');
process.kill(pid,'SIGUSR2');
for(let n=0;n<120&&existsSync(file);n++)await sleep(500);
if(existsSync(file))throw Error('Shutdown unconfirmed');
console.log('S11 disposed');
JS
