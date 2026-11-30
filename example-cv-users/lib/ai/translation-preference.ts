const prefix='example-cv-users:smart-translation:';
const listeners=new Set<()=>void>();
const memory=new Set<string>();
export function subscribeTranslation(listener:()=>void){
  listeners.add(listener);
  return ()=>{listeners.delete(listener);};
}
export function readTranslation(scope:string|undefined){
  if(!scope)return false;
  try{return sessionStorage.getItem(prefix+scope)==='yes';}
  catch{return memory.has(scope);}
}
export function setTranslation(scope:string,enabled:boolean){
  if(enabled)memory.add(scope);
  else memory.delete(scope);
  try{
    if(enabled)sessionStorage.setItem(prefix+scope,'yes');
    else sessionStorage.removeItem(prefix+scope);
  }catch{/* Keep the choice in memory for this document. */}
  for(const listener of listeners)listener();
}
export function forgetTranslation(keep?:string){
  for(const key of memory)if(key!==keep)memory.delete(key);
  try{
    for(const key of Object.keys(sessionStorage))
      if(key.startsWith(prefix)&&key!==prefix+keep)sessionStorage.removeItem(key);
  }catch{/* Storage can be unavailable. */}
  for(const listener of listeners)listener();
}
