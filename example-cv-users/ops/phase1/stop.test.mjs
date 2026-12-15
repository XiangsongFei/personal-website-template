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
    const selector=terminate.match(/FOR observed IN\n([^]*?)\n LOOP/)[1];
    assert.match(terminate,/IF observed.label_mismatch THEN\s+RAISE WARNING/);
    assert.doesNotMatch(terminate.slice(terminate.indexOf('\n LOOP')),/application_name/);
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
# Test the unmodified selection query over synthetic rows only. No signal.
db <<'SQL'
WITH pg_roles(oid,rolname) AS (
 VALUES (10::oid,'goal_c_r3_probe_api'),(11::oid,'goal_c_r3_probe_verifier'),(12::oid,'other')
), pg_stat_activity AS (
 SELECT cases.*,clock_timestamp() backend_start,current_database() datname,
        (d.oid::bigint+offset_id)::oid AS datid,'client backend' backend_type,NULL::inet client_addr,-1 client_port
 FROM (VALUES (-1,10::oid,'goal_c_r3_probe_api','unexpected',0),
              (-2,11::oid,'goal_c_r3_probe_verifier','goal-c-phase1-verifier',0),
              (-3,12::oid,'other','goal-c-hosted-text',0),
              (-4,12::oid,'goal_c_r3_probe_api','goal-c-hosted-text',0),
              (-5,10::oid,'goal_c_r3_probe_api','goal-c-hosted-text',1))
 AS cases(pid,usesysid,usename,application_name,offset_id)
 CROSS JOIN pg_database d WHERE d.datname=current_database()
), selected AS (
${selector}
)
SELECT 1 / (count(*)=2 AND bool_or(pid=-1 AND label_mismatch)
 AND bool_or(pid=-2 AND NOT label_mismatch))::int AS selector_ok FROM selected;
SQL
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
