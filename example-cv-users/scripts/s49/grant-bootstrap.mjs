// Disposable S4.9 database fixture. The native M4/M7/M5 operations still own
// their transactions, and the physical business gate stays closed.
import assert from 'node:assert/strict';
import {approvedShareRunName} from '../s411-share/run-label.mjs';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {project as j4Project} from '../j1-a/sql.mjs';
import {j4RecoveryFence} from '../j4/catalog-recovery.mjs';
import {j5CatalogFence} from '../j5/native-target.mjs';
import {j6aCatalogFence} from '../j6/native-target.mjs';

export const s49RunNumber=process.env.S49_ACCEPTANCE_RUN??'r03';
assert.match(s49RunNumber,/^r(?:0[3-9]|10)$/);
const shareProject=process.env.S411_SHARE_ACCEPTANCE_RUN;
if(shareProject!==undefined)assert.match(shareProject,approvedShareRunName);
export const s49Project=shareProject??'s49-private-assets-acceptance-'+s49RunNumber;
export const s49Issuer='https://users.auth.example.invalid/auth/v1';
const oldProject='ecv-s33a-20261109-7dd22a81';
const oldIssuer='http://127.0.0.1:56321/auth/v1';

const m3='20261109104800_s3_business_grants.sql';
const m4='20261109104802_s3_create_site_commands.sql';
const m5='20261110183047_s3_registered_business_proofs.sql';
const m7='20261111045535_s3_private_service_identity.sql';

const authorityName='site_private.auth_source_identity()';
const sourceFiles={
  [authorityName]:m7,
  'site_private.business_identity()':m3,
  'site_private.lock_proof_configuration()':m5,
  'site_private.business_qualified()':m5,
  'site_private.check_ticket_claims(jsonb)':m5,
  'site_api.create_site(jsonb)':m4,
  'site_private.register_business_ticket(jsonb)':m7,
  'site_api.apply_business_grant(jsonb)':m5,
};

const sha=body=>createHash('sha256').update(body).digest('hex');
const names=Object.keys(sourceFiles);
const bodyOf=def=>{
  const match=/AS \$function\$([\s\S]*)\$function\$\s*$/.exec(def);
  assert.ok(match,'Expected an original PostgreSQL function definition');
  return match[1];
};
const update=(def,marker,substitute)=>{
  assert.equal(def.split(marker).length,2,'Unexpected S4.9 migration marker '+marker);
  return def.replace(marker,substitute);
};
const enter=(stage,arg)=>" PERFORM s49_bootstrap.enter('"+stage+"',"+arg+");\n";
const finish=(stage,arg)=>" PERFORM s49_bootstrap.finish('"+stage+"',"+arg+");\n";
const qualificationGuards={
  'site_private.business_identity()':'WHERE singleton AND enabled)',
  'site_private.lock_proof_configuration()':'WHERE singleton AND enabled AND proof_verifier_ready)',
};
const textScopeGuard=' AND s49_text_bridge.current_site() IS NULL';
const bootstrapGuard=(definition,name,condition,j4)=>{
  const before=qualificationGuards[name]+(j4?textScopeGuard:'');
  return update(definition,before+' THEN',before+condition+' THEN');
};
const changesFor=j4=>({
  [authorityName]:def=>j4?def:update(def,oldIssuer,s49Issuer),
  'site_private.business_identity()':def=>bootstrapGuard(def,'site_private.business_identity()',
    " AND coalesce(s49_bootstrap.current_stage(),'') NOT IN ('site','issue')",j4),
  'site_private.lock_proof_configuration()':def=>bootstrapGuard(def,'site_private.lock_proof_configuration()',
    ' AND s49_bootstrap.current_stage() IS NULL',j4),
  'site_private.business_qualified()':def=>update(def,'BEGIN\n',
    "BEGIN\n IF s49_bootstrap.current_stage()='site' THEN\n  PERFORM 1 FROM site_private.business_identity();\n  RETURN true;\n END IF;\n"),
  'site_private.check_ticket_claims(jsonb)':def=>j4?def:update(def,oldProject,s49Project),
  'site_api.create_site(jsonb)':def=>update(update(def,'BEGIN\n','BEGIN\n'+enter('site','input')),
    ' RETURN response;',finish('site','site')+' RETURN response;'),
  'site_private.register_business_ticket(jsonb)':def=>update(update(def,
    ' PERFORM site_private.check_ticket_claims(p);\n INSERT',enter('register','p')+' PERFORM site_private.check_ticket_claims(p);\n INSERT'),
  ' RETURN true;',finish('register','NULL')+' RETURN true;'),
  'site_api.apply_business_grant(jsonb)':def=>{
    const opened=update(def,'BEGIN\n','BEGIN\n'+enter('issue',"envelope->'proof'"));
    const timed=update(opened,"t+interval '30 minutes',t+interval '12 hours'",
      "least(t+interval '30 minutes',s49_bootstrap.deadline()),least(t+interval '12 hours',s49_bootstrap.deadline())");
    return update(timed,' RETURN result;',finish('issue','g.id')+' RETURN result;');
  },
});

const metadata=`encode(sha256(convert_to(jsonb_build_array(
  oid,pronamespace,proowner,proacl,proconfig,prosecdef,provolatile,proisstrict,proparallel,proleakproof,
  prokind,prolang,prorettype,proretset,proargtypes)::text,'UTF8')),'hex')`;

function validateSources(original,j4){
  for(const name of names){
    const file=readFileSync(new URL('../../supabase/migrations/'+sourceFiles[name],import.meta.url),'utf8');
    const qualified=name.slice(0,name.indexOf('(')).replace('.','[.]');
    const definitions=[...file.matchAll(new RegExp('^CREATE (?:OR REPLACE )?FUNCTION '+qualified+'[(][\\s\\S]*?[$]fn[$]([\\s\\S]*?)[$]fn[$];','gm'))];
    assert.equal(definitions.length,1,name);
    let expected=definitions[0][1];
    if(j4&&name===authorityName)expected=update(expected,oldIssuer,s49Issuer);
    if(j4&&name==='site_private.check_ticket_claims(jsonb)')expected=update(expected,oldProject,j4Project);
    if(j4&&Object.hasOwn(qualificationGuards,name)){
      const guard=qualificationGuards[name];
      expected=update(expected,guard+' THEN',guard+textScopeGuard+' THEN');
    }
    assert.equal(bodyOf(original[name]),expected,name);
  }
}

export function prepareGrantBootstrap(sql,{j4Target,j5Target,j6aTarget}={}){
  assert.ok([j4Target,j5Target,j6aTarget].filter(Boolean).length<=1,'NATIVE_BOOTSTRAP_SOURCE_PROFILE');
  const j4=Boolean(j4Target??j5Target??j6aTarget);
  const pinnedTarget=j6aTarget?j6aCatalogFence(j6aTarget):j5Target?j5CatalogFence(j5Target):
    j4Target?j4RecoveryFence({...j4Target,label:'source'}):'';
  const initialProject=j4?j4Project:oldProject;
  const initialIssuer=j4?s49Issuer:oldIssuer;
  const identity=JSON.parse(sql(`SELECT json_build_object('system',system_identifier::text,'db',
    (SELECT oid::text FROM pg_database WHERE datname=current_database())) FROM pg_control_system();`));
  for(const value of [identity.system,identity.db])assert.match(value,/^[1-9][0-9]{0,19}$/);
  const inventory=JSON.parse(sql(`SELECT json_object_agg(n.name,json_build_object('definition',pg_get_functiondef(p.oid),'seal',${metadata}))
    FROM (VALUES ${names.map(name=>"('"+name+"')").join(',')}) n(name) JOIN pg_proc p ON p.oid=to_regprocedure(n.name);`));
  const original=Object.fromEntries(names.map(name=>[name,inventory[name].definition]));
  validateSources(original,j4);
  const changes=changesFor(j4);
  const patched=Object.fromEntries(names.map(name=>[name,changes[name](original[name])]));
  const retained={...original,[authorityName]:patched[authorityName]};
  const fence=`BEGIN;
  SET LOCAL search_path=pg_catalog;
  ${pinnedTarget}
  SELECT pg_advisory_xact_lock(3303,5);
  DO $target$ BEGIN
    IF session_user<>'supabase_admin' OR current_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02'
      OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR current_setting('server_version_num')<>'170012'
      OR NOT EXISTS(SELECT FROM pg_control_system() WHERE system_identifier::text='${identity.system}')
      OR NOT EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND oid::text='${identity.db}')
      OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
      OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.business_runtime'::regclass AND convalidated
          AND contype='c' AND pg_get_expr(conbin,conrelid)='(NOT proof_verifier_ready)')
    THEN RAISE EXCEPTION 'S49_BOOTSTRAP_TARGET_DRIFT'; END IF;
  END $target$;`;
  const verify=defs=>names.map(name=>{
    const {seal}=inventory[name];
    assert.match(seal,/^[a-f0-9]{64}$/);
    return `DO $catalog$ BEGIN
      IF NOT EXISTS(SELECT FROM pg_proc WHERE oid='${name}'::regprocedure
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${sha(bodyOf(defs[name]))}' AND ${metadata}='${seal}')
      THEN RAISE EXCEPTION 'S49_BOOTSTRAP_CATALOG_DRIFT'; END IF;
    END $catalog$;`;
  }).join('\n');
  const format=defs=>names.map(name=>defs[name].trimEnd()+';').join('\n');
  const configuration=(project,issuer)=>`
    ALTER TABLE site_private.business_runtime
      DROP CONSTRAINT business_runtime_project_ref_check, DROP CONSTRAINT business_runtime_auth_issuer_check;
    UPDATE site_private.business_runtime SET project_ref='${project}',auth_issuer='${issuer}';
    ALTER TABLE site_private.business_runtime
      ADD CONSTRAINT business_runtime_project_ref_check CHECK (project_ref='${project}'),
      ADD CONSTRAINT business_runtime_auth_issuer_check CHECK (auth_issuer='${issuer}');`;
  return {
    install:`${fence}
      ${verify(original)}
      DO $empty$ BEGIN
        IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE project_ref='${initialProject}' AND auth_issuer='${initialIssuer}')
          OR EXISTS(SELECT FROM s49_bootstrap.scopes) OR EXISTS(SELECT FROM s49_bootstrap.contexts)
          OR EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM site_private.proof_generations)
          OR EXISTS(SELECT FROM site_private.s49_native_runs)
          OR NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE NOT enabled)
        THEN RAISE EXCEPTION 'S49_BOOTSTRAP_NOT_EMPTY'; END IF;
      END $empty$;
      ${j4?'':configuration(s49Project,s49Issuer)}
      ${format(patched)}
      ${verify(patched)}
      COMMIT;`,
    closeOperations:`${fence}
      ${verify(patched)}
      UPDATE s49_bootstrap.scopes SET closed_at=clock_timestamp() WHERE closed_at IS NULL;
      DO $close$ BEGIN
        IF EXISTS(SELECT FROM s49_bootstrap.contexts) THEN RAISE EXCEPTION 'S49_BOOTSTRAP_CONTEXT_REMAINS'; END IF;
      END $close$;
      ${format(retained)}
      ${verify(retained)}
      COMMIT;`,
    restoreIdentity:`${fence}
      ${verify(retained)}
      DO $close$ BEGIN
        IF NOT EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE NOT enabled)
          OR EXISTS(SELECT FROM s49_bootstrap.scopes WHERE closed_at IS NULL)
          OR EXISTS(SELECT FROM s49_bootstrap.contexts)
        THEN RAISE EXCEPTION 'S49_BOOTSTRAP_CLOSE_REQUIRED'; END IF;
      END $close$;
      ${j4?'':configuration(oldProject,oldIssuer)}
      ${format(original)}
      ${verify(original)}
      COMMIT;`,
    ...(j4?{readPhase:`BEGIN READ ONLY;
      ${pinnedTarget}
      SELECT CASE WHEN ${names.map(name=>`EXISTS(SELECT FROM pg_proc WHERE oid='${name}'::regprocedure
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${sha(bodyOf(original[name]))}' AND ${metadata}='${inventory[name].seal}')`).join(' AND ')}
        THEN 'original' WHEN ${names.map(name=>`EXISTS(SELECT FROM pg_proc WHERE oid='${name}'::regprocedure
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='${sha(bodyOf(patched[name]))}' AND ${metadata}='${inventory[name].seal}')`).join(' AND ')}
        THEN 'patched' ELSE 'drift' END;
      ROLLBACK;`}:{}),
    originalBodiesSha256:sha(JSON.stringify(names.map(name=>[name,sha(bodyOf(original[name]))]))),
  };
}
