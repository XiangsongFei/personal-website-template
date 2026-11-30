import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {uuid} from '../../lib/business/protocol.mjs';
import {shareReaderRole} from '../s49/local-database.node.mjs';

const ownerRpc='site_api.s411_share_owner(text,text,text)';
const historyRpc='site_api.s410_read_history(text,jsonb)';
const publicationRpc='site_api.s411_owner_publication(uuid,text,jsonb)';
const readerRpc='site_private.pdf_share_resolve(text,uuid)';
const storageRpc='s49_storage_gate.allow_pdf_share(text,text,text)';
const legacyOwnerRpcs=['site_api.publish_site(uuid,jsonb,text)','site_api.unpublish_site(uuid,jsonb,text)'];
const legacyPublicRpc='public.read_public_text(text,text)';
export const closeLegacyPublicationAcl=`
  REVOKE EXECUTE ON FUNCTION ${legacyOwnerRpcs.join(',')} FROM authenticated;
  REVOKE EXECUTE ON FUNCTION ${legacyPublicRpc} FROM anon;`;
const executor='ecv_pdf_share_executor';
const internal='site_private.s411_share_owner_isolated_body';
const guardedDatabase="current_database()<>'ecv_s411_local'";
const sha=value=>createHash('sha256').update(value).digest('hex');
const qid=value=>{
  assert.ok(uuid(value),'SHARE_UNBOUND_UUID');
  return "'"+value+"'::uuid";
};
const files=[
  ['s410/01-owner-history-read.sql','s410_target','s410-local-candidate'],
  ['s411/01-closed-publication-basis.sql','s411_target','s411-local-candidate'],
  ['s411/02-closed-publication-transaction.sql','s411_target','s411-local-candidate'],
  ['s411/03-closed-publication-projection.sql','s411_target','s411-local-candidate'],
  ['s411/04-closed-publication-history.sql','s411_target','s411-local-candidate'],
  ...['01-closed-share','02-closed-storage-read','03-closed-history-events'].map(file=>[
    's411-share/'+file+'.sql','pdf_share_target','s411-share-local-candidate',
  ]),
];

export function shareSqlInventory(){
  return files.map(([file,setting,value])=>{
    const source=readFileSync('supabase/candidates/'+file,'utf8');
    let executable=source;
    // The publication installation guard alone needs the combined local
    // database name. Never alter a runtime predicate or an installed body.
    if(file.startsWith('s411/')){
      assert.equal(source.split(guardedDatabase).length,2,file);
      assert.ok(source.indexOf(guardedDatabase)<source.indexOf('END;\n$guard$;'),file);
      executable=source.replace(guardedDatabase,"current_database()<>'ecv_s49_r02'");
    }
    return {file,sourceSha256:sha(source),sha256:sha(executable),
      body:"SET ecv."+setting+"='"+value+"';\n"+executable};
  });
}

export function createShareScope({stack,budget,inventory,save}){
  const {sql,readOnly,cleanupTasks}=stack;
  const observe=query=>{
    budget.take('independentSqlObservations');
    return JSON.parse(readOnly(query));
  };
  const identity=observe(`SELECT json_build_object('system',system_identifier::text,'db',
    (SELECT oid::text FROM pg_database WHERE datname=current_database())) FROM pg_control_system();`);
  assert.ok(Object.values(identity).every(id=>/^[0-9]{1,20}$/.test(id)));
  const fence=`BEGIN; SET LOCAL search_path=pg_catalog;
    SELECT pg_advisory_xact_lock(3303,5);
    DO $bound$ BEGIN
      IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'ecv_s49_r02'
        OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR current_setting('server_version_num')<>'170012'
        OR NOT EXISTS(SELECT FROM pg_control_system() WHERE system_identifier::text='${identity.system}')
        OR NOT EXISTS(SELECT FROM pg_database WHERE datname=current_database() AND oid::text='${identity.db}')
        OR EXISTS(SELECT FROM pg_stat_activity WHERE client_addr IS NOT NULL)
        OR EXISTS(SELECT FROM site_private.business_runtime WHERE enabled OR proof_verifier_ready)
        OR EXISTS(SELECT FROM site_private.text_publication_runtime WHERE write_enabled OR public_read_enabled OR outbox_enabled)
      THEN RAISE insufficient_privilege; END IF;
    END $bound$;`;
  let installed=false,original;
  function check(role,signature){return `has_function_privilege('${role}','${signature}','EXECUTE')`;}
  function change(commands){sql(fence+commands+'\nCOMMIT;');}
  function verifyClosed(){
    if(!installed)return;
    const closed=observe(`SELECT json_build_object(
      'gates',(SELECT NOT owner_enabled AND NOT reader_enabled AND reader_uid IS NULL AND reader_sid IS NULL
        FROM site_private.pdf_share_runtime),
      'history',(SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime),
      'publication',(SELECT NOT enabled FROM site_private.s411_publication_runtime),
      'grants',(SELECT count(*) FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
        +(SELECT count(*) FROM site_private.s410_history_grants WHERE revoked_at IS NULL)
        +(SELECT count(*) FROM site_private.s411_publication_grants WHERE revoked_at IS NULL),
      'links',(SELECT count(*) FROM site_private.pdf_shares WHERE revoked_at IS NULL AND expires_at>clock_timestamp()),
      'leases',(SELECT count(*) FROM site_private.pdf_share_read_leases),
      'role',(SELECT rolcanlogin OR rolbypassrls OR rolsuper FROM pg_roles WHERE rolname='${shareReaderRole}'),
      'connections',(SELECT count(*) FROM pg_stat_activity WHERE usename='${shareReaderRole}'),
      'execute',${check('authenticated',ownerRpc)} OR ${check('authenticated',historyRpc)}
        OR ${check('authenticated',publicationRpc)} OR ${check(shareReaderRole,readerRpc)}
        OR ${check('authenticated',storageRpc)},
      'bridge',to_regprocedure('${internal}(text,text,text)') IS NOT NULL);`);
    assert.deepEqual(closed,{gates:true,history:true,publication:true,grants:0,links:0,leases:0,role:false,connections:0,execute:false,bridge:false});
    save('shareClosed',closed);
    return closed;
  }
  function close(){
    if(!installed)return;
    change(`
      SELECT pg_advisory_xact_lock(3410,1);
      UPDATE site_private.pdf_share_runtime SET owner_enabled=false,reader_enabled=false,reader_uid=NULL,reader_sid=NULL;
      UPDATE site_private.s410_history_runtime SET read_enabled=false,joint_qualification=false;
      UPDATE site_private.s411_publication_runtime SET enabled=false;
      UPDATE site_private.pdf_shares SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      UPDATE site_private.pdf_share_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      UPDATE site_private.s411_publication_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      DELETE FROM site_private.pdf_share_read_leases;
      REVOKE EXECUTE ON FUNCTION ${ownerRpc},${historyRpc},${publicationRpc} FROM authenticated;
      REVOKE EXECUTE ON FUNCTION ${storageRpc} FROM authenticated;
      REVOKE EXECUTE ON FUNCTION ${readerRpc} FROM ${shareReaderRole};
      REVOKE USAGE ON SCHEMA site_private FROM ${shareReaderRole};
      ALTER ROLE ${shareReaderRole} NOLOGIN;
      ${original?original+`; DROP FUNCTION ${internal}(text,text,text);
        REVOKE EXECUTE ON FUNCTION s49_text_bridge.enter(uuid),s49_text_bridge.finish() FROM ${executor};
        REVOKE USAGE ON SCHEMA s49_text_bridge FROM ${executor};`:''}
    `);
    original=undefined;
  }
  function install(){
    assert.deepEqual(inventory.map(({file,sha256})=>({file,sha256})),
      shareSqlInventory().map(({file,sha256})=>({file,sha256})));
    // Stock S3.6 ships with these EXECUTEs present even when its runtime
    // switches are false. The independent S4.11 guards require both layers
    // closed before any of the new functions may be installed.
    change(closeLegacyPublicationAcl);
    const publicClosed=observe(`SELECT to_json(NOT bool_or(has_function_privilege(r,f,'EXECUTE')))
      FROM unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
      CROSS JOIN unnest(ARRAY[${[...legacyOwnerRpcs,legacyPublicRpc].map(f=>"'"+f+"'").join(',')}]) f;`);
    assert.equal(publicClosed,true);
    save('legacyPublicationClosed',{aclClosed:publicClosed,sqlSha256:sha(closeLegacyPublicationAcl)});
    for(const {file,sha256,sourceSha256,body} of inventory){
      save('installingCandidate',{file,sha256});
      sql(body);
      stack.evidence.applicationSql.push({file,sha256,sourceSha256});
    }
    installed=true;
    cleanupTasks.push(close);
    const closed=observe(`SELECT json_build_object(
      'runtime',(SELECT NOT owner_enabled AND NOT reader_enabled FROM site_private.pdf_share_runtime),
      'limits',(SELECT json_build_array(min_minutes,max_minutes,active_limit,total_limit) FROM site_private.pdf_share_runtime),
      'rls',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='site_private' AND c.relname LIKE 'pdf_share%' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity),
      'privateTables',(SELECT NOT bool_or(has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE'))
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        CROSS JOIN unnest(ARRAY['anon','authenticated','authenticator','service_role']) r
        WHERE n.nspname='site_private' AND c.relname LIKE 'pdf_share%' AND c.relkind='r'),
      'fixedReadPolicy',EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='pdf_share_pinned_native_read'),
      'functions',(SELECT bool_and(prosecdef AND pg_get_userbyid(proowner)='${executor}') FROM pg_proc
        WHERE oid IN ('${ownerRpc}'::regprocedure,'${readerRpc}'::regprocedure,'${storageRpc}'::regprocedure)),
      'temporaryReaderClosed',(SELECT NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper AND NOT rolinherit
        FROM pg_roles WHERE rolname='${shareReaderRole}'),
      'executionClosed',(SELECT NOT bool_or(has_function_privilege(r,f,'EXECUTE'))
        FROM unnest(ARRAY['anon','authenticated','authenticator','service_role','${shareReaderRole}']) r
        CROSS JOIN unnest(ARRAY['${ownerRpc}','${readerRpc}','${historyRpc}','${publicationRpc}']) f));`);
    assert.deepEqual(closed,{runtime:true,limits:[1,129600,30,200],rls:5,privateTables:true,fixedReadPolicy:true,
      functions:true,temporaryReaderClosed:true,executionClosed:true});
    save('closedInstallation',{identity,...closed});
    save('installingCandidate',null);
    return 24;
  }
  function open({reader,runId}){
    assert.ok(installed&&!original);
    const def=observe(`SELECT to_json(pg_get_functiondef('${ownerRpc}'::regprocedure));`);
    const from='FUNCTION site_api.s411_share_owner(';
    assert.equal(def.split(from).length,2);
    const clone=def.replace(from,'FUNCTION '+internal+'(');
    change(`
      DO $scope$ BEGIN
        IF NOT EXISTS(SELECT FROM s49_text_bridge.windows WHERE run_id=${qid(runId)})
          OR NOT EXISTS(SELECT FROM auth.sessions s WHERE (s.user_id,s.id)=(${qid(reader.uid)},${qid(reader.sid)})
            AND s.not_after>clock_timestamp())
          OR EXISTS(SELECT FROM site_data.site_members WHERE auth_user_id=${qid(reader.uid)})
        THEN RAISE insufficient_privilege; END IF;
      END $scope$;
      ${clone};
      ALTER FUNCTION ${internal}(text,text,text) OWNER TO ${executor};
      REVOKE ALL ON FUNCTION ${internal}(text,text,text) FROM PUBLIC,anon,authenticated,authenticator,service_role;
      GRANT USAGE ON SCHEMA s49_text_bridge TO ${executor};
      GRANT EXECUTE ON FUNCTION s49_text_bridge.enter(uuid),s49_text_bridge.finish() TO ${executor};
      CREATE OR REPLACE FUNCTION site_api.s411_share_owner(view_key text,command_raw text,fingerprint_arg text)
      RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET TimeZone='UTC' AS $bridge$
      DECLARE result jsonb;
      BEGIN
        PERFORM s49_text_bridge.enter(NULL::uuid);
        result:=${internal}(view_key,command_raw,fingerprint_arg);
        PERFORM s49_text_bridge.finish();
        RETURN result;
      END;
      $bridge$;
      GRANT EXECUTE ON FUNCTION ${ownerRpc},${historyRpc} TO authenticated;
      GRANT USAGE ON SCHEMA site_private TO ${shareReaderRole};
      GRANT EXECUTE ON FUNCTION ${readerRpc} TO ${shareReaderRole};
      ALTER ROLE ${shareReaderRole} LOGIN;
      UPDATE site_private.pdf_share_runtime SET owner_enabled=true,reader_enabled=true,reader_uid=${qid(reader.uid)},reader_sid=${qid(reader.sid)};
      UPDATE site_private.s410_history_runtime SET read_enabled=true,joint_qualification=true;
    `);
    original=def;
    cleanupTasks.push(close);
    save('shareScope',{role:shareReaderRole,readerUid:reader.uid,readerSid:reader.sid,ownerBodySha256:sha(def),runId});
  }
  function grant(kind,actor,seconds=900){
    assert.ok(Number.isSafeInteger(seconds)&&seconds>0&&seconds<=1200);
    const tables={share:'pdf_share_grants',history:'s410_history_grants',publication:'s411_publication_grants'};
    assert.ok(Object.hasOwn(tables,kind));
    budget.take('specialtyGrants');
    change(`INSERT INTO site_private.${tables[kind]} SELECT ${qid(actor.siteId)},${qid(actor.uid)},${qid(actor.sid)},
      ${qid(actor.grantId)},at,at+interval '${seconds} seconds',NULL FROM (SELECT statement_timestamp() at) wall;`);
  }
  return {install,open,close,verifyClosed,grant,observe,change};
}
