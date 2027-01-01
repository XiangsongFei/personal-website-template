import {uuid} from '../../../../lib/business/protocol.mjs';
const slot='ecv-enterprise-selection';
// A tab hint is never an authorization. Directory rechecks the signed page,
// and an absent organization is never substituted with a different one.
export function selection(scope:string){
 const empty={id:null as string|null,page:0};
 if(typeof window==='undefined')return empty;
 try{
  const stored=JSON.parse(sessionStorage.getItem(slot)??'null');
  if(stored?.scope===scope&&uuid(stored.id)&&Number.isSafeInteger(stored.page)&&stored.page>=0&&stored.page<=1000)
    return {id:String(stored.id),page:Number(stored.page)};
 }catch{console.warn('Organization choice unavailable');}
 return empty;
}
export function remember(scope:string,id:string|null,page:number){
 try{
  if(id)sessionStorage.setItem(slot,JSON.stringify({scope,id,page}));
  else sessionStorage.removeItem(slot);
 }catch{console.warn('Organization choice not persisted');}
}
