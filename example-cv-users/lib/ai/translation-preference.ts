const prefix='example-cv-users:smart-translation:';
const ownerKey=(scope:string)=>'owner-v1:'+scope;
const listeners=new Set<()=>void>();
const memory=new Set<string>();
export function subscribeTranslation(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function readTranslation(scope:string|undefined,owner=false){
  if(!scope)return false;
  const key=owner?ownerKey(scope):scope;
  try{return sessionStorage.getItem(prefix+key)==='yes';}
  catch{return memory.has(key);}
}
export function setTranslation(scope:string,enabled:boolean,owner=false){
  const key=owner?ownerKey(scope):scope;
  if(enabled)memory.add(key);
  else memory.delete(key);
  try{
    if(enabled)sessionStorage.setItem(prefix+key,'yes');
    else sessionStorage.removeItem(prefix+key);
  }catch{/* Keep the choice in memory for this document. */}
  for(const listener of listeners)listener();
}
export function forgetTranslation(keep?:string){
  const keepKeys=keep?[keep,ownerKey(keep)]:[];
  for(const key of memory)if(!keepKeys.includes(key))memory.delete(key);
  try{
    for(const key of Object.keys(sessionStorage))
      if(key.startsWith(prefix)&&!keepKeys.includes(key.slice(prefix.length)))sessionStorage.removeItem(key);
  }catch{/* Storage can be unavailable. */}
  for(const listener of listeners)listener();
}
