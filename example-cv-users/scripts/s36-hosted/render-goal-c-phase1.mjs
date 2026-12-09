import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderCandidate } from './render-goal-c-text-candidate.mjs';
import { supportsPhaseOnePostgres } from './goal-c-text-postgrest.mjs';

const target = 'makwjnbubmrmopjhzror';
const stage33Path = '33/33-closed-owner-credential-watermark.sql';
const stage33Hash = '08b4135fbda20241755e2bacc46a2ad5abe01b55a5be1f1451d388c9f79a4503';
const sha = value => createHash('sha256').update(value).digest('hex');
const artifacts = new URL('../../supabase/candidates/goal-c-hosted-text/', import.meta.url);
const secretsActivation = new URL('../../supabase/candidates/goal-c/activate-owner-credential-watermark.sql', import.meta.url);

function replaceOne(source, anchor, replacement) {
  if (source.split(anchor).length !== 2) throw new Error('Missing unique Phase 1 source anchor');
  return source.replace(anchor, () => replacement);
}

function functionBody(sql, name, delimiter) {
  const definition = sql.match(new RegExp('^CREATE (?:OR REPLACE )?FUNCTION ' + name.replace('.', '\\.') +
    '\\([^\\n]*\\n[^\\n]* AS \\$' + delimiter + '\\$([\\s\\S]*?)^\\$' + delimiter + '\\$;', 'm'));
  if (!definition) throw new Error('Missing Phase 1 function ' + name);
  return {sql:definition[0], body:definition[1]};
}

function assembleSession(overlay) {
  const original = functionBody(overlay,'goal_c_r3_private.session_identity','session').sql;
  let actor = original.replace('CREATE FUNCTION goal_c_r3_private.session_identity() RETURNS TABLE (uid uuid, sid uuid)',
    'CREATE FUNCTION goal_c_r3_private.session_actor(require_scope boolean)\nRETURNS TABLE (uid uuid, sid uuid, started timestamptz, password_at bigint)');
  actor = replaceOne(actor, '  claim_sid uuid;', '  claim_sid uuid;\n  session_start timestamptz;\n  login_at bigint;\n  jwt_issued bigint;');
  actor = replaceOne(actor, '  SELECT w.seconds, w.verified_until INTO STRICT policy', `  IF NOT require_scope THEN
    IF jsonb_typeof(claims->'iat') IS DISTINCT FROM 'number'
       OR coalesce(claims->>'iat','') !~ '^[0-9]{1,12}$'
       OR EXISTS(SELECT FROM jsonb_array_elements(claims->'amr') a
         WHERE a->>'method'='token_refresh' OR (a->>'method'='password'
           AND (jsonb_typeof(a->'timestamp') IS DISTINCT FROM 'number'
             OR coalesce(a->>'timestamp','') !~ '^[0-9]{1,12}$')))
    THEN RAISE insufficient_privilege; END IF;
    jwt_issued:=(claims->>'iat')::bigint;
    SELECT max((a->>'timestamp')::bigint) INTO login_at FROM jsonb_array_elements(claims->'amr') a
      WHERE a->>'method'='password';
    IF login_at IS NULL OR login_at<=0 OR login_at>jwt_issued
       OR jwt_issued>extract(epoch FROM now_at) OR login_at<floor(extract(epoch FROM now_at))::bigint-60
    THEN RAISE insufficient_privilege; END IF;
  END IF;
  SELECT s.created_at INTO STRICT session_start FROM auth.sessions s
    WHERE s.id=claim_sid AND s.user_id=claim_uid;
  IF NOT goal_c_r3_private.live_credential(claim_uid,session_start) THEN RAISE insufficient_privilege; END IF;
  SELECT w.seconds, w.verified_until INTO STRICT policy`);
  actor = replaceOne(actor,'      JOIN goal_c_r3_private.scope b','      LEFT JOIN goal_c_r3_private.scope b');
  actor = replaceOne(actor,'s.created_at + make_interval(secs => policy.seconds) > now_at',
    `s.created_at + make_interval(secs => policy.seconds) > now_at OR
        (require_scope AND s.created_at + interval '30 minutes' > now_at
          AND EXISTS(SELECT FROM goal_c_r3_private.pilot p WHERE (p.uid,p.last_sid)=(a.id,s.id)
            AND p.activity_enabled AND p.approved_until>now_at AND p.last_activity<=now_at
            AND p.last_activity>now_at - interval '5 minutes'))`);
  actor = replaceOne(actor,'        AND b.approved_until > now_at)', '        AND (NOT require_scope OR b.approved_until > now_at))');
  actor = replaceOne(actor,'  RETURN QUERY SELECT claim_uid, claim_sid;', '  RETURN QUERY SELECT claim_uid, claim_sid, session_start, login_at;');
  const wrapper = `CREATE OR REPLACE FUNCTION goal_c_r3_private.session_identity() RETURNS TABLE(uid uuid,sid uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT a.uid,a.sid FROM goal_c_r3_private.session_actor(true) a;
$scope$;`;
  let proof = functionBody(overlay,'goal_c_r3_private.check_bound_intent','intent').sql.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
  proof = replaceOne(proof,'  -- check_ticket_claims validates canonical fields and the Proof generation.',
    `  PERFORM pg_catalog.pg_advisory_xact_lock_shared(3303,5);
  IF NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND enabled AND proof_verifier_ready)
  THEN RAISE insufficient_privilege; END IF;
  -- check_ticket_claims validates canonical fields and the Proof generation.`);
  proof = replaceOne(proof,'    AND (s.not_after IS NULL OR s.not_after > now_at)',
    '    AND (s.not_after IS NULL OR s.not_after > now_at)\n    AND goal_c_r3_private.live_credential(a.id,s.created_at)');
  return [
    actor, 'REVOKE ALL ON FUNCTION goal_c_r3_private.session_actor(boolean) FROM PUBLIC,anon,authenticated,authenticator,service_role;',
    wrapper, proof,
  ].join('\n');
}

export function renderPhaseOne(options) {
  const {projectRef, stagesDirectory, serverVersionNum = 170012} = options;
  if (!supportsPhaseOnePostgres(serverVersionNum)) throw new Error('Unsupported Phase 1 PostgreSQL version');
  const {files,manifest} = renderCandidate(options);
  const stage33 = readFileSync(join(stagesDirectory,stage33Path),'utf8');
  const activation = readFileSync(secretsActivation,'utf8');
  if (sha(stage33)!==stage33Hash || sha(activation)!=='86a426bc7fc85d4b0bd43034a47fd9935754f4fc200243e70c5ff1d4db322792')
    throw new Error('Unexpected Stage 33 source fingerprint');
  const legacy = functionBody(files.get('stage-07.sql'),'site_private.auth_source_identity','fn');
  const adapt = source => replaceOne(source.replaceAll(target, projectRef), "server_version_num')<>'170011'", "server_version_num')<>'170012'");
  let watermark = replaceOne(adapt(stage33),'ab1c79fb8a312c259ee72a33048a262453f4b7cf1ab10e2e706483a75f6d28d2',sha(legacy.body));
  watermark = replaceOne(watermark,' INSERT INTO site_credential.owner_credential_watermarks(auth_user_id,changed_at)',
    ' PERFORM pg_catalog.pg_advisory_xact_lock(3303,5);\n INSERT INTO site_credential.owner_credential_watermarks(auth_user_id,changed_at)');
  const after33 = functionBody(watermark,'site_private.auth_source_identity','fn');
  const actualAuth = replaceOne(after33.body,'\nBEGIN\n -- Only the dedicated', `\nBEGIN\n IF session_user = 'goal_c_r3_probe_api' THEN
  RETURN QUERY SELECT x.uid, x.sid FROM goal_c_r3_private.session_identity() x;
  RETURN;
 END IF;
 -- Only the dedicated`);
  let arm = replaceOne(adapt(activation),'7036ca319e76e3036292eaaca00d0eea6bd48e2e1ac2d961bcccf33b52bc8b0a',sha(actualAuth));
  arm = replaceOne(arm,'8a0c38b9d11f4620c23b447cca9244981ea0e4c6ef73508106192eb36ad33ff6',
    sha(functionBody(watermark,'site_private.owner_record_credential_change','fn').body));
  arm = replaceOne(arm,'REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;',
    `INSERT INTO goal_c_r3_private.credential_fence(singleton,activated_at) VALUES(true,clock_timestamp());
REVOKE ecv_s3_owner FROM postgres GRANTED BY postgres RESTRICT;`);

  for(const name of ['overlay-01.sql','overlay-04.sql'])
    files.set(name,replaceOne(files.get(name),sha(legacy.body),sha(after33.body)));
  files.set('stage-33-closed.sql',watermark);
  const template = name => readFileSync(new URL(name,artifacts),'utf8').replaceAll('__GOAL_C_PROJECT_REF__',projectRef);
  files.set('phase1-admission.sql',replaceOne(template('phase1-admission.sql'),'__GOAL_C_SESSION_AND_PROOF_BODIES__',assembleSession(files.get('overlay-01.sql'))));
  files.set('phase1-watermark-activation.sql',arm);
  files.set('phase1-open.sql',template('phase1-open.sql'));
  files.set('phase1-stop.sql',template('phase1-stop.sql'));
  files.set('phase1-closed-readback.sql',template('phase1-closed-readback.sql'));
  files.set('phase1-reconcile.sql',template('phase1-reconcile.sql'));
  // First build and validate the 17.12 sources, then retarget only the known
  // server-version predicates and the readiness fingerprint literal.
  if (serverVersionNum === 170011) {
    for (const [name, sql] of files) {
      const retargeted = sql.replaceAll(/(current_setting\('server_version_num'\)\s*<>\s*)'170012'/g, "$1'170011'");
      files.set(name, name === 'phase1-admission.sql'
        ? replaceOne(retargeted, projectRef + "/postgres/170012'", projectRef + "/postgres/170011'")
        : retargeted);
    }
  }
  return {files,manifest:{...manifest,
    serverVersionNum,
    frozenSources:[...manifest.frozenSources,{source:stage33Path,sha256:stage33Hash}],
    installOrder:manifest.installOrder.flatMap(name=>name==='session-policy-closed.sql'?['stage-33-closed.sql',name]:[name]).concat('phase1-admission.sql'),
    separateApprovals:{credentialWatermark:'phase1-watermark-activation.sql',textOpening:'phase1-open.sql',emergencyStop:'phase1-stop.sql'},
    readOnly:{restoreCheck:'phase1-closed-readback.sql',originalKey:'phase1-reconcile.sql'},
    files:Object.fromEntries([...files].map(([name,sql])=>[name,sha(sql)])),
  }};
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [stagesDirectory,projectRef,outputDirectory,...flags] = process.argv.slice(2);
  const versionFlag=flags.find(flag=>flag.startsWith('--pg-version='));
  if (!stagesDirectory||!projectRef||!outputDirectory||new Set(flags).size!==flags.length||
      flags.filter(flag=>flag.startsWith('--pg-version=')).length>1||
      flags.some(flag=>flag!=='--include-platform-acl'&&!/^--pg-version=17001[12]$/.test(flag)))
    throw new Error('Usage: render-goal-c-phase1.mjs <sealed-stages-directory> <project-ref> <new-output-directory> [--pg-version=170011|170012] [--include-platform-acl]');
  const {files,manifest}=renderPhaseOne({stagesDirectory,projectRef,
    serverVersionNum:versionFlag?Number(versionFlag.split('=')[1]):170012,includePlatformAcl:flags.includes('--include-platform-acl')});
  mkdirSync(outputDirectory,{mode:0o700});
  for(const [name,sql] of files)writeFileSync(join(outputDirectory,name),sql,{mode:0o600,flag:'wx'});
  writeFileSync(join(outputDirectory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'});
}
