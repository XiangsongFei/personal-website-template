import assert from 'node:assert/strict';
import {replaceOnce,sha256} from '../j1-a/inputs.mjs';
import {literal,localBridge} from '../j1-a/sql.mjs';
import {j6aNativeRun} from '../j6/native-target.mjs';

// Derive the same closed Auth bridge with an exact target marker. Business
// activation, qualification issuance and service startup have separate gates.
export function closedTransport(entries,run,socket,label='source') {
  assert.ok(/^j[345]-[0-9a-f]{16}$/.test(run)||j6aNativeRun.test(run),'JOINT_BRIDGE_RUN');
  assert.ok(label==='source'||label==='restore'&&run.startsWith('j4-'),'JOINT_BRIDGE_TARGET');
  const marker=label==='source'?run:run+'-restore';
  const root='/private/tmp/ecv-'+marker;
  assert.equal(socket,root+'/pgsock','JOINT_BRIDGE_SOCKET');
  const original=localBridge(entries,'j1-b');
  const sql=replaceOnce(original,"current_setting('j1a.run') !~ '^j1-b-[0-9a-f]{16}$' OR inet_server_addr() IS NOT NULL",
    `current_setting('j1a.run',true) IS DISTINCT FROM ${literal(marker)}
 OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
 OR current_setting('data_directory') IS DISTINCT FROM ${literal(root+'/pg')}
 OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(socket)}
 OR current_user<>'supabase_admin' OR session_user IS DISTINCT FROM current_user`);
  return {label,marker,sql,sha256:sha256(sql),basis:sha256(original)};
}
