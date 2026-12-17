// Offline assembly for an existing Auth project with no prior business install.
// Use #209 as the only source for request validation, RLS, revisions and receipts.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {renderManagedProduct} from './render-managed-product.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
const input=name=>readFileSync(new URL('../../supabase/candidates/admin-minimal/'+name+'.sql',import.meta.url),'utf8');
const pins={
  'authority.sql':'702fb7c4161ce342d6952b155f0cfca4ceb5c6069e8e75a0015b50669645c285',
  'text.sql':'29d257276134a0648cbe8fccba0f77f0620041db106e719883156855451c725a',
  'managed.sql':'6f51bd45e94b4f18061cd1a5dc3ebdca838b77a62998fbbe045f24262e5463b9',
  'stop.sql':'d68a9cae6458ffde3e0e0f6f6f2d1256320a3b6eed864eca23e6c89b399f98db'
};
function once(sql,anchor,replacement){
  if(sql.split(anchor).length!==2)throw Error('Minimal save anchor drift');
  return sql.replace(anchor,()=>replacement);
}
function part(sql,start,end){
  const a=sql.indexOf(start),b=sql.indexOf(end,a+start.length);
  if(a<0||b<=a)throw Error('Missing pinned fragment');
  return sql.slice(a,b);
}
function target(sql){
  // The closed pilot runtime was never installed on this type of target.
  // Both the exact project and issuer now live in the product runtime.
  return once(sql,'site_private.business_runtime','cv_product_private.runtime')
    .replace(' AND NOT proof_verifier_ready','');
}
export function renderMinimalSave(options){
  const original=renderManagedProduct(options);
  for(const [k,v] of Object.entries(pins))if(original.sha256[k]!==v)throw Error('Unexpected #209 source '+k);
  const source=original.install.get('authority.sql');
  const control=part(source,'CREATE ROLE ecv_product_api','-- Management changes');
  const epochSource=once(part(source,'-- Management changes','-- The managed gateway'),
    'IF OLD.enabled IS DISTINCT FROM NEW.enabled OR OLD.epoch<>NEW.epoch THEN',
    'IF OLD.enabled IS DISTINCT FROM NEW.enabled OR OLD.epoch<>NEW.epoch OR OLD.security_hold<>NEW.security_hold THEN');
  const epochs=once(epochSource,"IF TG_TABLE_NAME='runtime' THEN",`IF TG_TABLE_NAME='runtime' THEN
   IF OLD.retired_at IS NOT NULL
      OR (OLD.activated_at IS NOT NULL AND
          (OLD.activated_at,OLD.trigger_definition) IS DISTINCT FROM (NEW.activated_at,NEW.trigger_definition))
      OR (NEW.retired_at IS NOT NULL AND (OLD.enabled OR NEW.enabled OR OLD.activated_at IS NULL))
   THEN RAISE insufficient_privilege; END IF;`);
  const oldActor=part(source,'CREATE FUNCTION cv_product_private.actor','-- Read-only, private startup witness');
  const check=part(oldActor,'    OR NOT EXISTS(SELECT FROM cv_product_private.runtime',' THEN RAISE insufficient_privilege; END IF;');
  const generation=part(oldActor,' SELECT a.security_epoch INTO',' IF enroll THEN');
  let actor=once(oldActor,check,`    OR NOT EXISTS(SELECT FROM cv_product_private.runtime WHERE singleton AND enabled
       AND project_ref='makwjnbubmrmopjhzror' AND auth_issuer='https://makwjnbubmrmopjhzror.supabase.co/auth/v1'
       AND retired_at IS NULL FOR SHARE)
    OR EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE nspname IN ('site_private','site_data','goal_c_r3_private'))
    OR EXISTS(SELECT FROM cv_product_private.accounts a WHERE a.uid=u AND (NOT a.enabled OR a.security_hold))
`);
  actor=once(actor,'goal_c_r3_private.live_credential','cv_product_private.live_credential');
  actor=once(actor,'AND enabled AND (invalid_before','AND enabled AND NOT security_hold AND (invalid_before');
  actor=once(actor,generation,` SELECT (extract(epoch FROM enabled_since)*1000000)::bigint INTO STRICT global_generation
 FROM cv_product_private.runtime WHERE singleton AND enabled AND retired_at IS NULL;
`);
  const template=input('authority');
  const markHash=sha(template.split('$mark$')[1]);
  const bound=sql=>once(sql,'__MARK_HASH__',markHash);
  let authority=once(bound(template),'-- @control',control.trim());
  authority=once(authority,'-- @epochs',epochs.trim());
  authority=once(authority,'-- @actor',actor.trim());
  const text=once(target(original.install.get('text.sql')),'<>10','<>9');
  let gate=once(target(original.install.get('managed.sql')),sha(oldActor.split('$actor$')[1]),sha(actor.split('$actor$')[1]));
  gate=once(gate,'REVOKE EXECUTE ON FUNCTION cv_product_api.identity() FROM ecv_product_request;','');
  const install=new Map([['authority.sql',authority],['text.sql',text],['managed.sql',gate]]);
  const activate=bound(input('activate')),stop=target(original.stop),retire=input('retire');
  const artifacts=[...install,['activate.sql',activate],['stop.sql',stop],['retire.sql',retire]];
  for(const [,sql] of artifacts){
    if(/\b(?:site_private|site_data|goal_c_r3_private|site_credential)\.|__\w+__|-- @/.test(sql))
      throw Error('Unresolved save dependency');
  }
  return {install,activate,stop,retire,sha256:Object.fromEntries(artifacts.map(([name,sql])=>[name,sha(sql)]))};
}
