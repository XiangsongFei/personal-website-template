import assert from 'node:assert/strict';
import {replaceOnce,sha256} from '../j1-a/inputs.mjs';
import {literal,localBridge} from '../j1-a/sql.mjs';

// Derive the same closed Auth bridge with an exact target marker. Business
// activation, qualification issuance and service startup have separate gates.
export function closedTransport(entries,run,socket) {
  assert.match(run,/^j[34]-[0-9a-f]{16}$/,'JOINT_BRIDGE_RUN');
  assert.equal(socket,'/private/tmp/ecv-'+run+'/pgsock','JOINT_BRIDGE_SOCKET');
  const original=localBridge(entries,'j1-b');
  const sql=replaceOnce(original,"current_setting('j1a.run') !~ '^j1-b-[0-9a-f]{16}$' OR inet_server_addr() IS NOT NULL",
    `current_setting('j1a.run',true) IS DISTINCT FROM ${literal(run)}
 OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
 OR current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(socket)}
 OR current_user<>'supabase_admin' OR session_user IS DISTINCT FROM current_user`);
  return {sql,sha256:sha256(sql),basis:sha256(original)};
}
