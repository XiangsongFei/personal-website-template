import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {literal} from '../j1-a/sql.mjs';

export const j6NativeRun=/^j6-[abc]-[a-f0-9]{16}$/;

export function j6NativeTarget(run){
  assert.match(run,j6NativeRun,'J6_NATIVE_RUN');
  const root='/private/tmp/ecv-'+run;
  const withMedia=run.startsWith('j6-b-'),withShare=run.startsWith('j6-c-');
  return {run,root,database:'ecv_s49_r02',data:join(root,'pg'),socket:join(root,'pgsock'),
    restSocket:join(root,'rest.sock'),authPort:withShare?19557:withMedia?19554:19552,
    postgresSocketPort:withShare?55478:withMedia?55477:55476,postgresTcpListen:false,
    ...(withShare?{workerPort:19556,workerOrigin:'https://localhost:19556',storagePort:19558}:
      withMedia?{workerPort:19553,workerOrigin:'https://localhost:19553',storagePort:19555}:
        {workerPort:19551,workerOrigin:'https://localhost:19551'})};
}

export const j6aNativeRun=/^j6-a-[a-f0-9]{16}$/;

export function j6aNativeTarget(run){
  assert.match(run,j6aNativeRun,'J6_A_NATIVE_RUN');
  return j6NativeTarget(run);
}

export function j6aSourceInputs(run){
  j6NativeTarget(run);
  const id=label=>j6aSceneId(run,label);
  const fixed=(labels,make)=>Object.fromEntries(labels.map(label=>[label,make(label)]));
  const both=['alice','bob'];
  const reader=run.startsWith('j6-c-')?'pdf-reader':run.startsWith('j6-b-')?'media-reader':null;
  const accounts=[...both,'worker',...(reader?[reader]:[])];
  return {run,sourceRunId:id('source-run'),workspaceRunId:id('private-workspace'),siteKeys:fixed(both,slot=>id('create-site/'+slot)),
    sourceProofIds:fixed(both,slot=>id('grant-proof/'+slot)),
    accounts:fixed(accounts,slot=>({uid:id('account/'+slot),email:run+'-'+slot+'@example.invalid'}))};
}

export function j6aSceneId(run,label){
  j6NativeTarget(run);
  assert.match(label,/^[a-z][a-z0-9/-]{0,95}$/,'J6_A_SCENE_KEY');
  const hash=createHash('sha256').update(run+'/'+label).digest('hex');
  return [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
}

export function j6CatalogFence({run,identity}){
  const t=j6NativeTarget(run);
  assert.match(identity,/^[a-f0-9]{64}$/,'J6_A_CATALOG_IDENTITY');
  return `SET LOCAL search_path=pg_catalog;
    DO $target$ BEGIN
      IF current_database()<>${literal(t.database)} OR session_user<>'supabase_admin' OR current_user<>session_user
        OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
        OR current_setting('server_version_num')<>'170012'
        OR current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
        OR current_setting('port') IS DISTINCT FROM ${literal(String(t.postgresSocketPort))}
        OR current_setting('data_directory') IS DISTINCT FROM ${literal(t.data)}
        OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(t.socket)}
        OR (SELECT encode(sha256(convert_to(system_identifier::text||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system())
          IS DISTINCT FROM ${literal(identity)}
      THEN RAISE EXCEPTION 'J6_A_NATIVE_CATALOG_DRIFT' USING ERRCODE='42501'; END IF;
    END $target$;`;
}
