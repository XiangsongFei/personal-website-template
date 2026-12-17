// Offline only. Cannot authorize, fund or connect to a database.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {renderMinimalSave} from './render-minimal-save.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
function once(text,needle,replacement){
  if(text.split(needle).length!==2)throw Error('Unexpected V41 AI patch anchor');
  return text.replace(needle,()=>replacement);
}
export function renderAdminAi(options){
  const {install}=renderMinimalSave(options);
  const authority=install.get('authority.sql');
  const gate=install.get('managed.sql');
  const actor=authority.split('$actor$')[1];
  const dispatch=gate.split('$dispatch$')[1];
  if(!actor||!dispatch||!dispatch.includes("WHEN 'read_resume_text_operation'"))throw Error('Missing V41 authorities');
  const updated=once(dispatch,'   ELSE RAISE insufficient_privilege;',`   WHEN 'owner_ai_admission' THEN
     IF NOT (args ?& ARRAY['action','args']) OR (SELECT count(*) FROM jsonb_object_keys(args))<>2 THEN
       RAISE invalid_parameter_value;
     END IF;
     RETURN cv_product_api.owner_ai_admission(args->>'action',args->'args');
   ELSE RAISE insufficient_privilege;`);
  const template=readFileSync(new URL('../../supabase/candidates/admin-ai/meter.sql',import.meta.url),'utf8');
  // Replacing a routine requires both existing ownership and temporary CREATE
  // on its private schema. Revoke the temporary grant within this same tx.
  const definition=`CREATE OR REPLACE FUNCTION cv_product_gate.dispatch(payload text,proof text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $dispatch$${updated}$dispatch$;`;
  const sql=once(once(once(template,'__V41_ACTOR_SHA__',sha(actor)),'__V41_DISPATCH_SHA__',sha(dispatch)),
    'SET LOCAL ROLE ecv_product_request;\n-- @dispatcher\nRESET ROLE;',
    `GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
SET LOCAL ROLE ecv_product_request;
${definition}
RESET ROLE;
REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;`);
  return {sql,sha256:sha(sql)};
}
