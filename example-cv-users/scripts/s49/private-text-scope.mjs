import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

export const textCandidatePath='supabase/candidates/s49/08-private-text-bridge-review.sql';
export const jointRpcs=['site_api.s49_private_text(text,jsonb)','site_api.s49_catalog_context()','site_api.s49_content_context(uuid,uuid)'];
const signatures=['site_private.business_identity()','site_private.lock_proof_configuration()',
  'site_private.resume_text_authorize(uuid,text)'];
const inventory=`SELECT json_agg(json_build_object('definition',pg_get_functiondef(p.oid),
  'owner',p.proowner,'acl',p.proacl,'config',p.proconfig) ORDER BY p.oid)
  FROM pg_proc p WHERE p.oid IN (${signatures.map(name=>"'"+name+"'::regprocedure").join(',')});`;

export function privateTextCandidate(){
  const source=readFileSync(textCandidatePath,'utf8');
  return {source,sha256:createHash('sha256').update(source).digest('hex')};
}

export function preparePrivateTextScope({sql,readOnly,evidence}){
  const {source,sha256}=privateTextCandidate();
  const original=JSON.parse(readOnly(inventory));
  assert.equal(original.length,signatures.length);
  let installed=false;
  return {
    install(){
      assert.equal(installed,false);
      sql(source);
      installed=true;
      evidence.applicationSql.push({file:'s49/'+textCandidatePath.split('/').at(-1),sha256});
    },
    restore(){
      if(!installed)return;
      const closed=JSON.parse(readOnly(`SELECT json_build_object(
        'windows',(SELECT count(*) FROM s49_text_bridge.windows),'contexts',(SELECT count(*) FROM s49_text_bridge.contexts),
        'execute',(SELECT bool_or(has_function_privilege(role,signature,'EXECUTE'))
          FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) role,
            unnest(ARRAY[${jointRpcs.map(name=>"'"+name+"'").join(',')}]) signature),
        'globals',(SELECT b.enabled OR b.proof_verifier_ready OR r.enabled
          OR t.write_enabled OR t.public_read_enabled OR t.outbox_enabled FROM site_private.business_runtime b,
          site_private.resume_text_runtime r,site_private.text_publication_runtime t));`));
      assert.deepEqual(closed,{windows:0,contexts:0,execute:false,globals:false});
      sql(`BEGIN; SELECT pg_advisory_xact_lock(3303,5);
        ${original.map(value=>value.definition+';').join('\n')}
        DROP FUNCTION ${jointRpcs.join(',')};
        DROP FUNCTION s49_text_bridge.finish(),s49_text_bridge.current_site(),s49_text_bridge.enter(uuid);
        DROP TABLE s49_text_bridge.contexts,s49_text_bridge.windows;
        DROP SCHEMA s49_text_bridge;
        COMMIT;`);
      assert.deepEqual(JSON.parse(readOnly(inventory)),original);
      assert.equal(readOnly("SELECT to_regnamespace('s49_text_bridge') IS NULL;"),'t');
      evidence.privateTextRestored={...closed,restored:true};
      installed=false;
    },
  };
}
