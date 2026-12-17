// The same HTTPS listener handles password-login bootstrap and the eight
// private text operations. It cannot activate/publish a site or issue grants.
import {TARGET} from '../../lib/config.ts';
import {productOrigin} from '../../lib/site/product-text.ts';
import {ownerTextPolicies} from '../../lib/site/owner-text-contract.ts';
import {createOwnerRpc} from '../../lib/business/owner-rpc.node.mjs';
import {createBusinessBinding} from '../../lib/business/binding.mjs';
import {deny,exact,uuid} from '../../lib/business/protocol.mjs';

const socketPath='/run/ecv-product-api/rpc/postgrest.sock';
const allowed=['get_my_site','read_introduction','save_text_draft','read_text_publication_operation',
  'read_resume_text','save_resume_text','read_resume_text_operation','read_introduction_receipt'];
const prepare={
  routine:'prepare_private_workspace',requestLimit:2,responseLimit:128,
  readCall:value=>exact(value,[]),
  readReply(value){
    const result=exact(value,['siteId']);
    if(!uuid(result.siteId))return deny('RESULT_UNKNOWN',503);
    return result;
  }
};
export function productService(){
  const binding=createBusinessBinding({project:TARGET,authIssuer:'https://'+TARGET+'.supabase.co/auth/v1',
    privateOrigin:productOrigin,registrarHost:'db.'+TARGET+'.supabase.co',socketPath});
  const routines=allowed.map(name=>{
    const item=ownerTextPolicies.find(policy=>policy.routine===name);
    if(!item)throw Error('PRODUCT_POLICY_MISSING');
    return item;
  });
  const rpc=createOwnerRpc({origin:productOrigin,profile:'cv_product_api',routines:[prepare,...routines]});
  return Object.freeze({
    // No caller-selected database, profile, port, identity or external origin.
    start({enabled,publishableKey,tls,trustedFingerprint,uid,gid}){
      if(enabled!==true||!publishableKey)return deny('NOT_CONFIGURED',503);
      return rpc.start({enabled,binding,publishableKey,tls,trustedFingerprint,listenHost:'127.0.0.1',
        listenPort:9743,peerPolicy:{uid,gid,access:'phase1-group-readonly'}});
    },
    handle:(request,options)=>rpc.handle(request,{...options,binding})
  });
}
