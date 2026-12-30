import {controlledSite} from './visitor-site.node.mjs';
import {assetId} from './contract.ts';

// The caller supplies an immutable PUBLIC revision, never an owner draft.
// Masking a project removes it before computing imageSlots. Position 0 is
// reserved for the portrait, even when the portrait was not published.
export function publicSnapshot(row){
 if(!row||row.published!==true||row.approved!==true||!Number.isSafeInteger(row.revision)||row.revision<1||
    typeof row.name!=='string'||!row.name.trim()||!Array.isArray(row.projects)||row.projects.length>127)return null;
 const projects=[];
 for(const p of row.projects){
  if(typeof p?.title!=='string'||!assetId(p.id)||projects.some(x=>x.id===p.id))return null;
  projects.push(Object.freeze({id:p.id,title:p.title}));
 }
 const slots=['avatar',...projects.map(p=>'project:'+p.id)];
 const exact=Array.isArray(row.imageSlots)&&row.imageSlots.length===slots.length&&slots.every((s,i)=>s===row.imageSlots[i]);
 return Object.freeze({site:row.site,origin:row.origin,revision:row.revision,approved:true,published:true,
  name:row.name,projects:Object.freeze(projects),imageSlots:Object.freeze(exact?slots:[])});
}
export function placements(manifest,revision,length){
 const map=new Map();
 if(manifest?.revision!==revision||!Array.isArray(manifest.images)||!Array.isArray(manifest.positions)||
    manifest.images.length!==manifest.positions.length||new Set(manifest.images).size!==manifest.images.length)return map;
 for(const [i,at] of manifest.positions.entries()){
  const image=manifest.images[i];
  if(!Number.isSafeInteger(at)||at<0||at>=length||map.has(at)||typeof image!=='string'||
     !/^\/images\/[a-f0-9-]{36}\.png$/u.test(image)||!assetId(image.slice(8,-4)))return new Map();
  map.set(at,image);
 }
 return map;
}
const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const headers={'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','cdn-cache-control':'no-store',
 'x-robots-tag':'noindex, nofollow','referrer-policy':'no-referrer',"content-security-policy":"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'"};
export function portfolio(config){
 const {origin,site,publication}=config;
 const get=async()=>{
  const snap=publicSnapshot(await publication(site));
  return snap?.origin===origin&&snap.site===site?snap:null;
 };
 const service=controlledSite({...config,publication:get});
 const closed=()=>new Response(null,{status:404,headers});
 return {async fetch(req){
  const u=new URL(req.url);
  if(u.origin!==origin||u.search||u.hash||req.method!=='GET')return closed();
  try{
   const snapshot=await get();
   if(!snapshot)return closed();
   const manifest=await service.fetch(new Request(origin+'/images/manifest'));
   if(!manifest.ok)return closed();
   const parsed=await manifest.json();
   const map=placements(parsed,snapshot.revision,snapshot.imageSlots.length);
   if(JSON.stringify(await get())!==JSON.stringify(snapshot)||parsed.revision!==snapshot.revision)return closed();
   if(u.pathname!=='/'){
    if(![...map.values()].includes(u.pathname))return closed();
    return service.fetch(req);
   }
   const img=i=>map.has(i)?'<img alt="" src="'+map.get(i)+'">':'';
   const body='<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+
    escape(snapshot.name)+'</title><style>body{margin:5vh auto;max-width:48rem;padding:20px;font:17px/1.6 system-ui;color:#154335;overflow-wrap:anywhere}img{max-width:100%;height:auto}article{border-top:1px solid #ccd9d2;margin-top:2em}header img{width:96px}</style><main><p>Example CV · 虚构测试站 / Synthetic portfolio</p><header>'+
    img(0)+'<h1>'+escape(snapshot.name)+'</h1></header>'+snapshot.projects.map((p,i)=>'<article><h2>'+escape(p.title)+'</h2>'+img(i+1)+'</article>').join('')+'</main></html>';
   return new Response(body,{headers});
  }catch(error){console.warn('Portfolio unavailable',error.name);return closed();}
 }};
}
