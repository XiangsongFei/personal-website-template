// Opt-in local PG regression. No host connections, roles, grants, business
// installation or real backend termination. Test only the post-COMMIT block.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {renderPhaseOne} from '../../scripts/s36-hosted/render-goal-c-phase1.mjs';

const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8'}).trim();
const stagesDirectory=process.env.PHASE1_STAGES;
const projectRef='z'.repeat(20);
for(const version of [170011,170012]){
  test('Phase 1 stop refuses unsafe termination on PostgreSQL '+version,()=>{
    assert.ok(stagesDirectory);
    assert.match(docker('info','--format','{{json .SecurityOptions}}'),/name=rootless/);
    const tag='postgres:17.'+(version-170000)+'-bookworm';
    const image=docker('image','inspect',tag,'--format','{{.Id}}');
    assert.match(image,/^sha256:[0-9a-f]{64}$/);
    const {files}=renderPhaseOne({stagesDirectory,projectRef,serverVersionNum:version});
    const sql=files.get('phase1-stop.sql');
    const [close,terminate,...rest]=sql.split('\nCOMMIT;\n');
    assert.deepEqual(rest,['']);
    assert.match(terminate,/BEGIN;[^]*DO \$terminate\$[^]*SELECT count\(\*\) AS remaining_phase1_backends/);
    assert.ok(!close.includes('pg_terminate_backend('));
    const marker=close.slice(close.indexOf("SELECT set_config('ecv.phase1_closed'"));
    assert.ok(marker.startsWith('SELECT set_config('));
    assert.doesNotMatch(marker+terminate,/\b(?:GRANT|ALTER|REVOKE|CREATE|DROP)\b/i);
    assert.match(terminate,/pg_terminate_backend\(observed.pid,1000\)/);
    const script=`set -euo pipefail
cd /tmp
openssl rand -hex 24 > pw
initdb --auth-local=peer --auth-host=scram-sha-256 --pwfile=pw > init.log
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout key -out crt
chmod 600 key
pg_ctl -l pg.log -o "-h 127.0.0.1 -k /tmp -c ssl=on -c ssl_cert_file=/tmp/crt -c ssl_key_file=/tmp/key" -w start
trap 'pg_ctl -m fast -w stop' EXIT
export PGPASSWORD="$(cat pw)" PGSSLMODE=verify-full PGSSLROOTCERT=/tmp/crt PGHOST=localhost PGHOSTADDR=127.0.0.1
db(){ psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -d postgres "$@"; }
cat > stop.sql <<'SQL'
${terminate}
COMMIT;
SQL
cat > marker.sql <<'SQL'
${marker}
SQL
reject(){
  local reason=$1
  shift
  if db "$@" -f stop.sql >actual 2>&1; then echo "unexpected acceptance: $reason"; exit 1; else rc=$?; fi
  if [[ $rc != 3 ]] || ! grep -F "ERROR:  PHASE1_TERMINATE_$reason" actual; then cat actual; exit 1; fi
}
reject SESSION
db -f marker.sql
reject SESSION
reject SCOPE -c "SET default_transaction_isolation='repeatable read'"
db -c 'SELECT pg_advisory_xact_lock(3303,5); SELECT pg_sleep(3)' > lock.log &
holder=$!
for i in {1..30}; do
  if [[ $(db -Atc "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted") == 1 ]]; then break; fi
  sleep .05
done
reject BUSY -f marker.sql
wait "$holder"
# Synthetic read-only projections in this disposable empty cluster only.
db <<'SQL'
CREATE SCHEMA site_private;
CREATE SCHEMA goal_c_r3_private;
CREATE VIEW site_private.business_runtime AS SELECT true singleton,false enabled,false proof_verifier_ready,
 '${projectRef}'::text project_ref,'https://${projectRef}.supabase.co/auth/v1'::text auth_issuer;
CREATE VIEW site_private.resume_text_runtime AS SELECT true singleton,false enabled;
CREATE VIEW site_private.text_publication_runtime AS SELECT true singleton,false write_enabled,false public_read_enabled,false outbox_enabled;
CREATE VIEW site_private.hosted_session_timebox AS SELECT true singleton,'${projectRef}'::text project_ref,now()-interval '1 minute' verified_until;
CREATE VIEW goal_c_r3_private.scope AS SELECT 1 WHERE false;
CREATE VIEW goal_c_r3_private.pilot AS SELECT now()+interval '1 minute' approved_until;
SQL
reject OPEN -f marker.sql
db -c "CREATE OR REPLACE VIEW goal_c_r3_private.pilot AS SELECT now()-interval '1 minute' approved_until"
reject PRIVILEGES -f marker.sql
`;
    const out=execFileSync('docker',['run','--rm','-i','--pull=never','--network','none','--cpus=1',
      '--memory=512m','--user','postgres','--cap-drop=ALL','--security-opt=no-new-privileges','--read-only',
      '--tmpfs','/var/lib/postgresql/data:rw,noexec,nosuid,mode=0700,uid=999,gid=999,size=180m',
      '--tmpfs','/tmp:rw,noexec,nosuid,mode=1777,size=16m','--entrypoint','bash',image,'-s'],
      {input:script,encoding:'utf8',stdio:['pipe','pipe','inherit']});
    assert.equal(out.match(/ERROR:  PHASE1_TERMINATE_/g)?.length,6);
    console.log(tag,image,out);
  });
}
