import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {uuid} from '../../lib/business/protocol.mjs';
import {outboxRole,outboxSignatures} from './outbox-flow.mjs';
import {publicationSources,publicationTargets} from './preflight.mjs';
import {publicationHosts} from './public-ingress.mjs';

export const anonymousRole='ecv_s411_anonymous_login';
export const ownerSignature='site_api.s411_owner_publication(uuid,text,jsonb)';
export const publicSignature='public.s411_public_snapshot(text)';
const identity="current_database()='ecv_s411_local' AND current_setting('ecv.s411_target',true)='s411-local-candidate' "
  +"AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''";
const requestRoles="'anon','authenticated','authenticator','service_role'";

export function installBoundPublicationSql(inventory,sql){
  const sources=inventory.sql.filter(file=>file.database===publicationTargets.publication);
  assert.deepEqual(sources.map(binding=>binding.path),
    publicationSources.map(path=>'supabase/candidates/'+path));
  for(const binding of sources){
    assert.equal(binding.role,'supabase_admin');
    const source=readFileSync(binding.path);
    assert.equal(createHash('sha256').update(source).digest('hex'),binding.sha256);
    sql(source.toString('utf8'),binding.role);
  }
}

export function observeClosedPublication(obs){
  const result=obs(`SELECT json_build_object(
    'scope',${identity},
    'business',(SELECT NOT enabled AND NOT proof_verifier_ready FROM site_private.business_runtime),
    'text',(SELECT NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled FROM site_private.text_publication_runtime),
    'history',(SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime),
    'file',(SELECT NOT enabled FROM site_private.s49_asset_runtime),
    'publication',(SELECT NOT enabled FROM site_private.s411_publication_runtime),
    'rls',(SELECT count(*) FROM pg_class WHERE oid IN ('site_private.s411_publication_runtime'::regclass,
      'site_private.s411_publication_grants'::regclass,'site_private.s411_snapshot_text'::regclass)
      AND relrowsecurity AND relforcerowsecurity),
    'publicExecute',(SELECT count(*) FROM unnest(ARRAY[${requestRoles}]) r
      WHERE has_function_privilege(r,'${publicSignature}','EXECUTE')),
    'ownerExecute',(SELECT count(*) FROM unnest(ARRAY[${requestRoles}]) r
      WHERE has_function_privilege(r,'${ownerSignature}','EXECUTE')),
    'outboxExecute',(SELECT count(*) FROM unnest(ARRAY[${requestRoles}]) r
      CROSS JOIN unnest(ARRAY[${outboxSignatures.map(name=>"'"+name+"'").join(',')}]) f
      WHERE has_function_privilege(r,f,'EXECUTE')),
    'ownerSecurity',(SELECT prosecdef AND (SELECT rolname FROM pg_roles WHERE oid=proowner)='ecv_s3_command_writer'
      FROM pg_proc WHERE oid='${ownerSignature}'::regprocedure),
    'anonSecurity',(SELECT prosecdef AND (SELECT rolname FROM pg_roles WHERE oid=proowner)='ecv_s36_public_reader'
      FROM pg_proc WHERE oid='${publicSignature}'::regprocedure));`);
  assert.deepEqual(result,{scope:true,business:true,text:true,history:true,file:true,publication:true,
    rls:3,publicExecute:0,ownerExecute:0,outboxExecute:0,ownerSecurity:true,anonSecurity:true});
  return result;
}

export function makePublicationRpcsCallable(sql){
  sql(`BEGIN;
    DO $scope$ BEGIN
      IF (${identity}) IS DISTINCT FROM true OR EXISTS(SELECT FROM pg_stat_activity WHERE client_addr IS NOT NULL)
        OR (SELECT enabled FROM site_private.s411_publication_runtime)
        OR (SELECT public_read_enabled OR outbox_enabled FROM site_private.text_publication_runtime)
      THEN RAISE EXCEPTION 'S411_UNBOUND_RPC_TARGET'; END IF;
    END $scope$;
    CREATE ROLE ${anonymousRole} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE ${outboxRole} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT anon TO ${anonymousRole} WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
    GRANT USAGE ON SCHEMA site_private TO ${outboxRole};
    GRANT EXECUTE ON FUNCTION ${outboxSignatures.join(',')} TO ${outboxRole};
    GRANT EXECUTE ON FUNCTION ${ownerSignature} TO authenticated;
    GRANT EXECUTE ON FUNCTION ${publicSignature} TO anon;
    COMMIT;`);
}

export function bindPublicationOwners({sql,actors,charge}){
  assert.equal(actors.length,2);
  assert.ok(actors.every(actor=>[actor.site,actor.uid,actor.sid,actor.grant].every(uuid)));
  assert.notEqual(actors[0].site,actors[1].site);
  assert.notEqual(actors[0].uid,actors[1].uid);
  charge({publicationGrant:2,historyGrant:2});
  const targets=actors.map(actor=>"('"+[actor.site,actor.uid,actor.sid,actor.grant].join("','")+"')");
  const addresses=actors.map((actor,index)=>"('"+actor.site+"'::uuid,'"+publicationHosts[index]+"')");
  sql(`BEGIN;
    DO $scope$ BEGIN
      IF (${identity}) IS DISTINCT FROM true OR (SELECT enabled FROM site_private.s411_publication_runtime)
        OR (SELECT public_read_enabled OR outbox_enabled FROM site_private.text_publication_runtime)
      THEN RAISE EXCEPTION 'S411_UNBOUND_QUALIFICATION_TARGET'; END IF;
    END $scope$;
    UPDATE site_data.site_domains SET state='active',verified_at=clock_timestamp()
      WHERE (site_id,hostname_normalized) IN (${addresses.join(',')}) AND kind='test' AND state='reserved' AND is_primary;
    INSERT INTO site_private.s411_publication_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
      SELECT site::uuid,uid::uuid,sid::uuid,business::uuid,statement_timestamp(),statement_timestamp()+interval '22 minutes'
      FROM (VALUES ${targets.join(',')}) t(site,uid,sid,business);
    INSERT INTO site_private.s410_history_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
      SELECT site::uuid,uid::uuid,sid::uuid,business::uuid,statement_timestamp(),statement_timestamp()+interval '22 minutes'
      FROM (VALUES ${targets.join(',')}) t(site,uid,sid,business);
    UPDATE site_private.s410_history_runtime SET read_enabled=true;
    UPDATE site_private.text_publication_runtime SET public_read_enabled=true;
    UPDATE site_private.s411_publication_runtime SET enabled=true;
    COMMIT;`);
}

export function closePublicationScope(sql){
  sql(`BEGIN;
    DO $scope$ BEGIN
      IF (${identity}) IS DISTINCT FROM true THEN RAISE EXCEPTION 'S411_UNBOUND_CLOSE_TARGET'; END IF;
    END $scope$;
    UPDATE site_private.text_publication_runtime SET public_read_enabled=false,outbox_enabled=false;
    UPDATE site_data.site_domains SET state='reserved',verified_at=NULL
      WHERE kind='test' AND state='active' AND hostname_normalized IN (${publicationHosts.slice(0,2).map(host=>"'"+host+"'").join(',')});
    DO $close$ BEGIN
      IF to_regclass('site_private.s411_publication_runtime') IS NOT NULL THEN
        UPDATE site_private.s411_publication_runtime SET enabled=false;
        UPDATE site_private.s411_publication_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;
      END IF;
      IF to_regprocedure('${ownerSignature}') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION ${ownerSignature} FROM authenticated;
      END IF;
      IF to_regprocedure('${publicSignature}') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION ${publicSignature} FROM anon;
      END IF;
      IF to_regrole('${anonymousRole}') IS NOT NULL THEN
        ALTER ROLE ${anonymousRole} NOLOGIN;
        REVOKE anon FROM ${anonymousRole};
      END IF;
      IF to_regrole('${outboxRole}') IS NOT NULL THEN
        ALTER ROLE ${outboxRole} NOLOGIN;
        REVOKE EXECUTE ON FUNCTION ${outboxSignatures.join(',')} FROM ${outboxRole};
        REVOKE USAGE ON SCHEMA site_private FROM ${outboxRole};
      END IF;
    END $close$;
    COMMIT;`);
}

export function observePublicationClose(obs){
  const closed=obs(`SELECT json_build_object(
    'scope',${identity},
    'publicationClosed',(SELECT NOT enabled FROM site_private.s411_publication_runtime),
    'publicAndOutboxClosed',(SELECT NOT public_read_enabled AND NOT outbox_enabled FROM site_private.text_publication_runtime),
    'activePublicationGrants',(SELECT count(*) FROM site_private.s411_publication_grants WHERE revoked_at IS NULL),
    'activeDomains',(SELECT count(*) FROM site_data.site_domains WHERE state='active' OR verified_at IS NOT NULL),
    'temporaryLogin',(SELECT count(*) FROM pg_roles WHERE rolname IN ('${anonymousRole}','${outboxRole}') AND rolcanlogin),
    'outboxSchema',has_schema_privilege('${outboxRole}','site_private','USAGE'),
    'outboxExecute',(SELECT count(*) FROM unnest(ARRAY[${outboxSignatures.map(name=>"'"+name+"'").join(',')}]) f
      WHERE has_function_privilege('${outboxRole}',f,'EXECUTE')),
    'privateExecute',has_function_privilege('authenticated','${ownerSignature}','EXECUTE'),
    'publicExecute',has_function_privilege('anon','${publicSignature}','EXECUTE'),
    'publicMembership',pg_has_role('${anonymousRole}','anon','SET'),
    'activeConnections',(SELECT count(*) FROM pg_stat_activity WHERE usename IN ('${anonymousRole}','${outboxRole}')));`);
  assert.deepEqual(closed,{scope:true,publicationClosed:true,publicAndOutboxClosed:true,activePublicationGrants:0,
    activeDomains:0,temporaryLogin:0,outboxSchema:false,outboxExecute:0,privateExecute:false,publicExecute:false,
    publicMembership:false,activeConnections:0});
  return closed;
}
