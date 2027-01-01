// Offline assembler. No database access, absolute URLs or customer identifiers.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {p76Install} from './p76-install.mjs';
import {p75Install} from './p75-install.mjs';
const sql=k=>readFileSync(new URL('../../supabase/candidates/s5-release-address/'+k+'.sql',import.meta.url),'utf8');
const once=(s,a,b)=>{
 if(s.split(a).length!==2)throw Error('ADDRESS_PREDECESSOR_DRIFT');
 return s.replace(a,()=>b);
};
function routine(s,name,delimiter){
 const start=s.indexOf(name),a=s.indexOf(delimiter,start),b=s.indexOf(delimiter,a+delimiter.length);
 if(start<0||a<0||b<0)throw Error('MISSING_PREDECESSOR');
 return {source:s.slice(start,b+delimiter.length)+';',hash:createHash('sha256').update(s.slice(a+delimiter.length,b)).digest('hex')};
}
export function addressReleaseInstall(actorHash){
 const predecessor=p76Install(actorHash);
 const fn=routine(predecessor,'CREATE OR REPLACE FUNCTION cv_product_api.s5_release(','$$');
 const history=routine(predecessor,'CREATE FUNCTION cv_product_private.s5_committed_history(','$history$');
 const slug=routine(p75Install(actorHash),'CREATE OR REPLACE FUNCTION cv_product_private.s5_slug_exists(','$$');
 const pins=[
  ['cv_product_private.actor(boolean)','postgres',actorHash],
  ['cv_product_api.s5_release(uuid,text,jsonb)','ecv_product_writer',fn.hash],
  ['cv_product_private.s5_committed_history(uuid,text,jsonb)','ecv_product_writer',history.hash],
  ['cv_product_private.s5_slug_exists(text)','postgres',slug.hash]
 ];
 const preflight=`DO $guard$
 BEGIN
 IF current_user<>'postgres' OR session_user<>current_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170012'
    OR NOT EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
    OR to_regclass('cv_product_private.s5_release_log') IS NOT NULL
    OR pg_has_role('postgres','ecv_product_writer','SET')
    OR has_schema_privilege('ecv_product_writer','cv_product_private','CREATE')
    OR has_schema_privilege('ecv_product_writer','cv_product_api','CREATE')
    OR EXISTS(SELECT FROM pg_class WHERE oid IN ('cv_product_private.s5_domains'::regclass,'cv_product_private.s5_addresses'::regclass,
     'cv_product_private.s5_events'::regclass) AND NOT(relrowsecurity AND relforcerowsecurity))
    ${pins.map(([key,owner,hash])=>`OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='${key}'::regprocedure AND proowner='${owner}'::regrole
     AND proconfig=ARRAY['search_path=""'] AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${hash}')`).join('\n    ')}
 THEN RAISE insufficient_privilege; END IF;
 END $guard$;`;
 const newHistory=once(history.source.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'),
   'current_rev:=coalesce(current_rev,0);',`current_rev:=coalesce(current_rev,(SELECT max(e.publication_revision)
   FROM cv_product_private.s5_events e WHERE e.site_id=target AND e.owner_id=u),0);`);
 let updated=once(fn.source,' request_key uuid;', ' release_blocked boolean; request_key uuid;');
 updated=once(updated," IF view_key IN ('rename-status'",` IF view_key IN ('release-info','release','cancel') THEN
   RETURN cv_product_private.s5_address_lifecycle(target,view_key,command);
 END IF;
 IF view_key='rename' THEN PERFORM pg_advisory_xact_lock(3303,55); END IF;
 u:=cv_product_private.s5_lock(target);
 SELECT coalesce((SELECT l.op IN ('release','freeze') FROM cv_product_private.s5_release_log l
  WHERE l.site_id=target AND l.owner_id=u ORDER BY seq DESC LIMIT 1),false) INTO release_blocked;
 IF release_blocked AND view_key='rename-status' THEN RETURN jsonb_build_object('enabled',false); END IF;
 IF release_blocked AND view_key IN ('rename-check','rename','review') THEN RAISE SQLSTATE 'PT409'; END IF;
 IF view_key IN ('rename-status'`);
 updated=once(updated,'publishable:=coalesce(cfg.publish_enabled', 'publishable:=coalesce(NOT release_blocked AND cfg.publish_enabled');
 updated=once(updated,'IF NOT publishable THEN RAISE insufficient_privilege; END IF;',`IF NOT publishable THEN RAISE insufficient_privilege; END IF;
  IF EXISTS(SELECT FROM cv_product_private.s5_release_log l WHERE l.site_id=target AND l.created_at>=prepared.created_at)
  THEN RAISE SQLSTATE 'PT409'; END IF;`);
 let output=sql('01-registry');
 for(const [label,body] of Object.entries({preflight,review:sql('03-review'),operation:sql('02-operation'),history:newHistory,release:updated})){
  output=once(output,'-- @'+label+'\n',body+'\n');
 }
 return output;
}
