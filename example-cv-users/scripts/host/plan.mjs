// Emit an un-routed mTLS bridge plan. No network access, DNS, auth or host changes.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
export function bridgePlan(config){
 const {name,role,certificate,origin}=config
 if(!['owner','editor','visitor'].includes(role)||!/^ecv-[a-z0-9-]{3,44}$/.test(name)||
    !/^[0-9a-f-]{32,36}$/u.test(certificate)||!/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/u.test(origin)||
    new URL(origin).origin!==origin)throw Error('CHECK_BRIDGE_TARGET')
 return {name,main:fileURLToPath(new URL('./bridge.mjs',import.meta.url)),compatibility_date:'2026-08-15',
  workers_dev:false,preview_urls:false,routes:[],vars:{ROLE:role,PRIVATE_ORIGIN:origin},
  mtls_certificates:[{binding:'TRANSPORT',certificate_id:certificate}]}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const cfg=bridgePlan(JSON.parse(readFileSync(process.argv[2],'utf8')))
 if(process.argv[3])writeFileSync(resolve(process.argv[3]),JSON.stringify(cfg,null,2),{flag:'wx',mode:0o600})
 else console.log(JSON.stringify({target:cfg.name,role:cfg.vars.ROLE,hasPublicRoutes:false,writes:false}))
}
