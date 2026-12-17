// Offline only. Keep the #208 private receiver variant intact. Never open the
// runtime or choose a database connection here.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const source=name=>readFileSync(new URL('../../supabase/candidates/admin-session/'+name+'.sql',import.meta.url),'utf8');
function pinned(name,expected){
  const sql=source(name);
  if(hash(sql)!==expected)throw Error('Unexpected #208 '+name);
  return sql;
}
function once(text,pattern,value){
  if(text.split(pattern).length!==2)throw Error('Managed SQL anchor drift');
  return text.replace(pattern,()=>value);
}

export function renderManagedProduct({projectRef,serverVersionNum}){
  if(projectRef!=='makwjnbubmrmopjhzror'||serverVersionNum!==170012)throw Error('Unexpected admin database');
  const authority=pinned('authority','b9c9030232dd18756956d32c199a4c7db7ab7fda535cc381fae97ffa689f7b64');
  const text=pinned('text','29d257276134a0648cbe8fccba0f77f0620041db106e719883156855451c725a');
  const stop=pinned('stop','b79260096a5533c00e6613c8e134695c2e22c13c437c93ba02ab1a067aeb50b3');

  // Only the hosted gateway principal and verified JWT role differ. The
  // unexposed legacy startup witness cannot authorize a managed request.
  const [prefix,actor,suffix]=authority.split('$actor$');
  const native=once(once(actor,
    "session_user<>'ecv_product_api' OR current_setting('role',true) IS DISTINCT FROM 'ecv_product_request'",
    "session_user<>'authenticator' OR current_setting('role',true) IS DISTINCT FROM 'authenticated'"),
    "c->>'role' IS DISTINCT FROM 'ecv_product_request'","c->>'role' IS DISTINCT FROM 'authenticated'");
  const managedAuthority=[prefix.replace(/-- The private PostgREST instance[^\n]*\n-- normalizing[^\n]*/,
    '-- The managed gateway verifies the user JWT. Only signed dispatch reaches product functions.'),native,suffix].join('$actor$');
  const gate=once(source('managed'),'__MANAGED_ACTOR_HASH__',hash(native));

  // Deny new managed requests atomically with product closure. Do not stop,
  // disconnect or revoke Supabase's shared authenticator or Auth accounts.
  const closed=once(once(stop,'UPDATE cv_product_private.runtime',`REVOKE EXECUTE ON FUNCTION public.ecv_account_text_v1(text,text) FROM authenticated;
-- The verifier was granted by its owner. The installer is not superuser.
GRANT ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
SET LOCAL ROLE ecv_product_request;
REVOKE EXECUTE ON FUNCTION cv_product_gate.dispatch(text,text) FROM authenticated;
RESET ROLE;
REVOKE ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
REVOKE USAGE ON SCHEMA cv_product_gate FROM authenticated;
DELETE FROM cv_product_gate.signing_key;
UPDATE cv_product_private.runtime`),'SELECT NOT enabled AS writes_closed,',`SELECT NOT enabled AS writes_closed,
 pg_try_advisory_xact_lock(3303,5) AS product_lock_clear,
 NOT EXISTS(SELECT FROM cv_product_gate.signing_key) AND
 NOT pg_has_role('postgres','ecv_product_request','SET') AND
 NOT has_schema_privilege('authenticated','cv_product_gate','USAGE') AND
 NOT has_function_privilege('authenticated','public.ecv_account_text_v1(text,text)','EXECUTE') AND
 NOT has_function_privilege('authenticated','cv_product_gate.dispatch(text,text)','EXECUTE') AS gate_closed,`)
    .replace('all four fields','all six fields')
    .replace('AS connections_zero','AS legacy_connections_zero');
  const install=new Map([['authority.sql',managedAuthority],['text.sql',text],['managed.sql',gate]]);
  return {install,stop:closed,sha256:Object.fromEntries([...install,['stop.sql',closed]].map(([n,s])=>[n,hash(s)]))};
}
