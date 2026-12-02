import assert from 'node:assert/strict';
import {join} from 'node:path';

export const j6aNativeRun=/^j6-a-[a-f0-9]{16}$/;
export const j6aPostgresSocketPort=55476;

export function j6aNativeTarget(run){
  assert.match(run,j6aNativeRun,'J6_A_NATIVE_RUN');
  const root='/private/tmp/ecv-'+run;
  return {run,root,database:'ecv_s49_r02',data:join(root,'pg'),socket:join(root,'pgsock'),
    restSocket:join(root,'rest.sock'),postgresSocketPort:j6aPostgresSocketPort,postgresTcpListen:false};
}
