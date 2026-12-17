// Presentation-only preferences. Neither key nor acknowledgement grants server access.
export const aiNoticeVersion='2026-12-beta-v1';
const prefix='example-cv-users:ai-preferences:';
const changed=new Set<()=>void>();
const fallback=new Map<string,string>();
const key=(account:string|undefined,field:string)=>account&&/^[a-f0-9]{64}$/.test(account)?prefix+account+':'+field:undefined;
function read(k:string|undefined){
  if(!k)return null;
  try{return localStorage.getItem(k);}catch{return fallback.get(k)??null;}
}
function put(k:string|undefined,value:string){
  if(!k)return;
  fallback.set(k,value);
  try{localStorage.setItem(k,value);}catch{/* In-memory only when storage is unavailable. */}
  for(const fn of changed)fn();
}
export function watchAiPreferences(fn:()=>void){
  changed.add(fn);
  function onStorage(event:StorageEvent){if(event.key===null||event.key.startsWith(prefix))fn();}
  window.addEventListener('storage',onStorage);
  return ()=>{changed.delete(fn);window.removeEventListener('storage',onStorage);};
}
export const hasAiNotice=(account:string|undefined)=>read(key(account,'notice'))===aiNoticeVersion;
export const acceptAiNotice=(account:string|undefined)=>put(key(account,'notice'),aiNoticeVersion);
export const hasSmartTranslation=(account:string|undefined)=>hasAiNotice(account)&&read(key(account,'translate'))===aiNoticeVersion;
export const chooseSmartTranslation=(account:string|undefined,enabled:boolean)=>
  put(key(account,'translate'),enabled&&hasAiNotice(account)?aiNoticeVersion:'off');
