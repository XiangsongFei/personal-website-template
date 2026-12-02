import assert from 'node:assert/strict';
import {existsSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {literal} from '../j1-a/sql.mjs';
import {portClosed} from '../j1-a/target.mjs';

const database='ecv_s49_r02';

// The J6 native adapter provisions this source under a new run ID. The
// recovery export starts only after all of its business listeners are gone.
export async function bindJ2JointRecoverySource({run,identity,target,take}){
  assert.match(run,/^j6-c-[0-9a-f]{16}$/,'J2_C2_SOURCE_RUN');
  assert.match(identity,/^[0-9a-f]{64}$/,'J2_C2_SOURCE_IDENTITY');
  assert.equal(typeof take,'function','J2_C2_SOURCE_METER');
  const root='/private/tmp/ecv-'+run;
  const socket=join(root,'pgsock');
  const port=55478;
  assert.deepEqual([target.root,target.socket,target.port,target.data],[root,socket,port,join(root,'pg')],'J2_C2_SOURCE_PATH');
  const info=lstatSync(root);
  assert.ok(info.isDirectory()&&realpathSync(root)===root&&info.uid===process.getuid()&&(info.mode&0o077)===0,
    'J2_C2_SOURCE_DIRECTORY');
  assert.ok(!existsSync(join(root,'rest.sock')),'J2_C2_SOURCE_POSTGREST_RESIDUE');
  for(const listener of [19556,19557,19558]){
    assert.ok(await portClosed(listener),'J2_C2_SOURCE_LISTENER_RESIDUE');
  }
  const observe=statement=>{
    assert.ok(statement.startsWith('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n'),'J2_C2_SOURCE_READ_ONLY');
    take({sql:1});
    return target.queryDatabase(database,statement,'supabase_admin',{},true).trim();
  };
  function recoveryPin(){
    return JSON.parse(observe(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
      SELECT json_build_object('database',current_database(),'run',current_setting('j1a.run',true),
        'local',current_database()=${literal(database)} AND current_user='supabase_admin' AND session_user=current_user
          AND inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
          AND current_setting('port')=${literal(String(port))} AND current_setting('server_version_num')='170012'
          AND current_setting('data_directory')=${literal(join(root,'pg'))}
          AND current_setting('unix_socket_directories')=${literal(socket)},
        'identity',encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||
          (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'));
      ROLLBACK;`));
  }
  assert.deepEqual(recoveryPin(),{database,run,local:true,identity},'J2_C2_SOURCE_PIN');
  return {target,recoveryPin,observe};
}
