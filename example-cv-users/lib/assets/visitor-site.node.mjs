import {restoredVisitor} from './derivatives.node.mjs';
import {assetId} from './contract.ts';

// The host supplies the approved site, live publication and generation.
// There is deliberately no write, grant or publish operation on this surface.
export function controlledSite({origin,site,generation,policy,store,publication,control}){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||!assetId(site)||
    typeof publication!=='function'||typeof control!=='function')throw Error('SITE_CONFIGURATION');
 const accepted=value=>value?.site===site&&value.origin===origin&&value.approved===true;
 async function version(){
  const row=await publication(site);
  return accepted(row)&&row.published===true&&Number.isSafeInteger(row.revision)&&row.revision>0?row.revision:0;
 }
 const reader=restoredVisitor(policy,store,site,version,generation,async()=>{
  const gate=await control(site);
  return accepted(gate)?gate:null;
 });
 const headers={'cache-control':'private, no-store','cdn-cache-control':'no-store','cross-origin-resource-policy':'same-origin'};
 const deny=()=>new Response(null,{status:404,headers});
 return {async fetch(request){
  const u=new URL(request.url);
  if(request.method!=='GET'||u.origin!==origin||u.search||u.hash)return deny();
  try{
   if(u.pathname==='/images/manifest'){
    const revision=await version();
    if(!revision)return deny();
    const links=await reader.links();
    const snapshot=await publication(site);
    if(!accepted(snapshot)||snapshot.published!==true||snapshot.revision!==revision)return deny();
    // Read order only from the same trusted, immutable published revision.
    // Plain gallery clients without placement information retain their old contract.
    const slots=snapshot.imageSlots;
    if(slots===undefined)return Response.json({revision,images:Object.values(links)},{headers});
    if(!Array.isArray(slots)||new Set(slots).size!==slots.length||
       !slots.every(k=>k==='avatar'||(typeof k==='string'&&k.startsWith('project:')&&assetId(k.slice(8)))))return deny();
    const images=[],positions=[];
    for(const [position,slot] of slots.entries()){
     if(!Object.hasOwn(links,slot))continue;
     images.push(links[slot]);positions.push(position);
    }
    return Response.json({revision,images,positions},{headers});
   }
   return await reader.serve(request);
  }catch(error){
   console.warn('Visitor authority unavailable',error instanceof Error?error.name:'unknown');
   return new Response(null,{status:503,headers});
  }
 }};
}
