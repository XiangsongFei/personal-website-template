import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {literal} from '../j1-a/sql.mjs';

export const nativeWorkspaceRun=/^j[57]-[a-f0-9]{16}$/;

export function j5NativeTarget(run){
  assert.match(run,nativeWorkspaceRun,'J5_NATIVE_RUN');
  const ai=run.startsWith('j7-');
  const root='/private/tmp/ecv-'+run;
  return {root,database:'ecv_s49_r02',data:join(root,'pg'),socket:join(root,'pgsock'),restSocket:join(root,'rest.sock'),
    workerPort:ai?19561:19541,workerOrigin:ai?'https://localhost:19561':'https://localhost:19541',
    authPort:ai?19562:19542,storagePort:ai?19563:19543,postgresSocketPort:ai?55479:55475,postgresTcpListen:false};
}

export function j5SourceInputs(run){
  j5NativeTarget(run);
  const id=label=>j5SceneId(run,label);
  const pair=label=>Object.fromEntries(['alice','bob'].map(slot=>[slot,id(label+'/'+slot)]));
  return {run,sourceRunId:id('source-run'),workspaceRunId:id('private-workspace'),siteKeys:pair('create-site'),sourceProofIds:pair('grant-proof'),
    accounts:Object.fromEntries(['alice','bob','worker'].map(slot=>[slot,{uid:id('account/'+slot),email:run+'-'+slot+'@example.invalid'}]))};
}

export function j5SceneId(run,label){
  j5NativeTarget(run);
  assert.match(label,/^[a-z][a-z0-9/-]{0,95}$/,'J5_SCENE_KEY');
  const hash=createHash('sha256').update(run+'/'+label).digest('hex');
  return [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
}

export function j5CatalogFence({run,identity}){
  const target=j5NativeTarget(run);
  assert.match(identity,/^[a-f0-9]{64}$/,'J5_NATIVE_CATALOG_IDENTITY');
  return `SET LOCAL search_path=pg_catalog;
DO $target$ BEGIN
  IF current_database()<>${literal(target.database)} OR session_user<>'supabase_admin' OR current_user<>session_user
    OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
    OR current_setting('server_version_num')<>'170012'
    OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
    OR current_setting('port') IS DISTINCT FROM ${literal(String(target.postgresSocketPort))}
    OR current_setting('data_directory') IS DISTINCT FROM ${literal(target.data)}
    OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(target.socket)}
    OR (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
       (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system())
        IS DISTINCT FROM ${literal(identity)}
  THEN RAISE EXCEPTION 'J5_NATIVE_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
END $target$;`;
}
