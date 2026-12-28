// Usage: node static-release.mjs OLD_CLIENT NEW_CLIENT PREPARED_OLD PREPARED_NEW [OTHER_RETAINED_CLIENT ...]
import {readdirSync,readFileSync,lstatSync} from 'node:fs';
import {join,relative} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

export function manifest(root){
 const paths=new Map();
 function visit(dir){
  for(const name of readdirSync(dir)){
   const file=join(dir,name),st=lstatSync(file);
   if(st.isDirectory())visit(file);
   else if(st.isFile())paths.set(relative(root,file),createHash('sha256').update(readFileSync(file)).digest('hex'));
   else throw Error('unexpected link or non-regular file');
  }
 }
 visit(join(root,'_next/static'));
 const {appBrowserEntry}=JSON.parse(readFileSync(join(root,'vinext-client-entry-manifest.json')));
 if(!paths.size||!paths.has(appBrowserEntry))throw Error('missing active entry');
 return {paths,entry:appBrowserEntry};
}
export function check(old,next,left,right,...retained){
 const identified=[old,next,...retained].map(manifest);
 const serving=[left,right].map(manifest);
 const paths=new Map();
 for(const src of identified)for(const [key,value]of src.paths){
  if(paths.has(key)&&paths.get(key)!==value)throw Error('immutable path collision: '+key);
  paths.set(key,value);
 }
 const reports=serving.map(({entry,paths:available},i)=>{
  let missing=[],different=[];
  for(const [key,value] of paths){
   if(!available.has(key))missing.push(key);
   else if(available.get(key)!==value)different.push(key);
  }
  return {entry,wrongEntry:entry!==identified[i].entry,missing,different};
 });
 return {pass:reports.every(x=>!x.wrongEntry&&!x.missing.length&&!x.different.length),required:paths.size,reports};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(process.argv.length<6)throw Error('four client directories required');
 const result=check(...process.argv.slice(2));
 console.log(JSON.stringify(result,null,2));
 if(!result.pass)process.exitCode=1;
}
