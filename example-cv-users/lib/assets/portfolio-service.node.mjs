// Private bindings only. The owner accepts signed-workspace events from Users.
// The visitor binding exposes only opaque handles and freshly rendered WebP.
import {imagePolicy} from './image-policy.node.mjs';
import {portfolioVariants} from './portfolio-variants.node.mjs';
import {boundControl} from './recovery-generation.mjs';
import {assetId} from './contract.ts';
import {resolve} from 'node:path';

const closed=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
export function portfolioService({site,origin,policyPath,authority,generation,control,read,clock=Date.now,expiresAt,prepared}){
 if(!assetId(site)||!Number.isSafeInteger(generation)||generation<1||
    !Number.isSafeInteger(expiresAt)||expiresAt<=clock()||resolve(policyPath)===resolve(authority)||
    !/^https:\/\/(?:sites\.example-cv\.com\/[a-z0-9-]+|[a-z0-9-]+\.sites\.example-cv\.com)$/u.test(origin))throw Error('MEDIA_TARGET');
 const variants=prepared?.render??portfolioVariants(read);
 const guard=boundControl(authority,policyPath,site,origin,control);
 const policy=imagePolicy(policyPath,prepared?.guard);
 async function active(){
  const gate=await guard.control();
  return gate?.generation===generation&&clock()<expiresAt;
 }
 async function owner(req){
  const url=new URL(req.url);
  if(req.method!=='POST'||url.origin!=='https://media.internal'||url.search||
     !['/owner-choice','/reference','/restore','/prepare','/commit'].includes(url.pathname))return closed();
  const body=await req.json();
  if(body?.site!==site)return closed();
  // Revocation must remain possible during a stop. No new grants in that state.
  const op=url.pathname.slice(1);
  if((op==='owner-choice'&&body.decision===true||op==='prepare'||op==='commit'&&body.action==='publish')&&!await active())return closed();
  if(prepared&&op==='owner-choice'&&body.decision===true){
   await prepared.stage(body);
   if(!await active())return closed();
  }
  try{return Response.json(policy.apply(op,body));}
  catch(error){if(error.message==='POLICY_CONFLICT')return new Response(null,{status:409});throw error;}
 }
 async function visitor(req){
  if(req.method!=='POST'||req.url!=='https://media.internal/visitor')return closed();
  const q=await req.json();
  if(!q||q.site!==site||q.origin!==origin||!Number.isSafeInteger(q.revision)||q.revision<1||
     !assetId(q.snapshot)||!Array.isArray(q.projects)||q.projects.length>127||
     new Set(q.projects).size!==q.projects.length||!q.projects.every(assetId)||!await active())return closed();
  const slots=['avatar',...q.projects.map(id=>'project:'+id)];
  const live=policy.projected(site,q.revision,prepared?q.snapshot:undefined);
  if(q.path===null){
   const images=slots.flatMap(slot=>live[slot]?[{slot,handle:live[slot]}]:[]);
   return Response.json({revision:q.revision,snapshot:q.snapshot,images},{headers:{'cache-control':'no-store'}});
  }
  const match=typeof q.path==='string'&&/^([a-f0-9-]{36})\.(thumb|detail)\.webp$/u.exec(q.path);
  if(!match)return closed();
  const slot=slots.find(k=>live[k]===match[1]);
  if(!slot||slot==='avatar'&&match[2]==='detail')return closed();
  return policy.serve(site,slot,match[1],{
   tier:match[2],published:async()=>await active()?q.revision:0,derivative:variants
  });
 }
 return {owner,visitor,close(){guard.close();policy.close();}};
}
