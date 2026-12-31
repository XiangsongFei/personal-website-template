import {publicationIndex} from './publication-index.mjs';
import {boundControl} from './recovery-generation.mjs';
import {portfolio,publicSnapshot} from './visitor-portfolio.node.mjs';
import {resolve} from 'node:path';

// Host-side composition. The pointer must refer to a committed public
// revision and the watermark belongs to a different recovery domain.
export function issuedPortfolio({authority,policyPath,indexPath,origin,site,generation,control,pointer,...options}){
 if(new Set([authority,policyPath,indexPath].map(p=>resolve(p))).size!==3||
   typeof pointer!=='function'||typeof control!=='function')throw Error('INDEPENDENT_CONTROL_REQUIRED');
 const gate=boundControl(authority,policyPath,site,origin,control);
 let index;
 try{
  index=publicationIndex(indexPath,{site,origin,project:publicSnapshot,pointer:async current=>{
   const state=await gate.control();
   if(!state||state.generation!==generation)return null;
   const row=await pointer(current);
   return row?.generation===generation?row:null;
  }});
  const app=portfolio({...options,origin,site,generation,control:gate.control,publication:index.publication});
  return {fetch:request=>app.fetch(request),record:(snapshot,receipt)=>index.prepare(generation,snapshot,receipt),
   close(){try{index.close();}finally{gate.close();}}};
 }catch(error){index?.close();gate.close();throw error;}
}
