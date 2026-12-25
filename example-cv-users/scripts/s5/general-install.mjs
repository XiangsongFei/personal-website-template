// Reuse the existing projection, revision comparison and idempotent receipt
// code. Deliberately do not re-run any predecessor setup or issuer changes.
import {readFileSync} from 'node:fs';
import {productionInstall} from './production-install.mjs';
const read=name=>readFileSync(new URL('../../supabase/candidates/s5-general/'+name+'.sql',import.meta.url),'utf8');
function once(input,from,to){
 if(input.split(from).length!==2)throw Error('Review changed predecessor: '+from);
 return input.replace(from,()=>to);
}
export function generalInstall(actorHash){
 if(!/^[a-f0-9]{64}$/.test(actorHash))throw Error('Missing actor pin');
 const base=productionInstall({actorHash,dispatchHash:'0'.repeat(64)});
 const start=base.indexOf('CREATE FUNCTION cv_product_api.s5_release(');
 const end=base.indexOf('REVOKE ALL ON FUNCTION cv_product_api.s5_release',start);
 if(start<0||end<start)throw Error('review provenance');
 let release=base.slice(start,end).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
 // For the admission probe only, target is the verified JWT subject.
 // Resolve the canonical workspace inside the same RPC and verify the actor
 // again under the same locks as normal reads. This route never returns text.
 release=once(release,'u uuid:=cv_product_private.s5_lock(target);','u uuid;');
 release=once(release,"IF view_key IS NULL OR view_key NOT IN ('source','details','status','review','receipt')",`
 IF view_key='admission' THEN
   IF command IS NOT NULL OR target IS DISTINCT FROM cv_product_private.actor(false) THEN RAISE insufficient_privilege; END IF;
   SELECT w.site_id INTO STRICT target FROM cv_product_private.workspaces w WHERE w.owner_id=cv_product_private.actor(false);
   u:=cv_product_private.s5_lock(target);
   RETURN jsonb_build_object('siteId',target,'admitted',true);
 END IF;
 u:=cv_product_private.s5_lock(target);
 IF view_key IN ('address','check','reserve') THEN
   RETURN cv_product_private.s5_address(target,view_key,command);
 END IF;
 IF view_key IS NULL OR view_key NOT IN ('source','details','status','review','receipt','submit')`);
 release=once(release,"IF desired COLLATE \"C\" IS DISTINCT FROM 'xiangsongfei' THEN RAISE insufficient_privilege; END IF;",
  "IF cv_product_private.s5_taken(desired) THEN RAISE insufficient_privilege; END IF;");
 release=once(release,"'pendingChanges',pending);",`'pendingChanges',pending,
    'reservation',cv_product_private.s5_address(target,'address',NULL),
    'publishing',(SELECT publish_enabled FROM cv_product_private.s5_policy WHERE singleton));`);
 release=once(release,"AND r.saved_basis=command->'basis'", "AND r.created_at>clock_timestamp()-interval '14 minutes' AND r.saved_basis=command->'basis'");
 release=once(release,"IF view_key IS NULL OR view_key NOT IN ('submit','receipt')",`IF view_key='submit' AND command->>'action'='publish' THEN
    IF command->'confirmation' IS DISTINCT FROM jsonb_build_object(
       'version',command->'sourceVersionId','accept',true,'languages',jsonb_build_array('zh','en'))
    THEN RAISE insufficient_privilege; END IF;
    command:=command-'confirmation';
 END IF;
 IF view_key IS NULL OR view_key NOT IN ('submit','receipt')`);
 release=once(release,'IF prepared.publication_revision<>revision',`IF NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND publish_enabled)
     OR NOT EXISTS(SELECT FROM cv_product_private.s5_domains d WHERE d.owner_id=u AND d.site_id=target
         AND d.slug=prepared.slug AND d.state='verified')
  THEN RAISE insufficient_privilege; END IF;
  IF prepared.created_at<=clock_timestamp()-interval '15 minutes' OR prepared.publication_revision<>revision`);
 release=once(release,'INSERT INTO cv_product_private.s5_events',`IF snap_id IS NOT NULL AND (prepared.created_at<=clock_timestamp()-interval '15 minutes'
       OR NOT EXISTS(SELECT FROM cv_product_private.s5_policy WHERE singleton AND publish_enabled))
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO cv_product_private.s5_events`);
 const guard=once(read('01-workspaces'),'BEGIN;',`BEGIN;
SET LOCAL ecv.s5_target='workspace-private-v1';
SET LOCAL ecv.actor_hash='${actorHash}';`);
 return [guard,release,read('02-seal')].join('\n');
}
export function privateControl(op,subject){
 if(!['enable-private','stop','stop-public','suspend','resume'].includes(op))throw Error('control');
 const targeted=['suspend','resume'].includes(op);
 if(targeted?!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(subject):subject!==undefined)throw Error('subject');
 return once(read('03-controls'),'BEGIN;',`BEGIN;
SET LOCAL ecv.s5_control='${op}';`+(targeted?`\nSET LOCAL ecv.s5_subject='${subject}';`:''));
}
