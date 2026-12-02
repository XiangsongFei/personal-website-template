import assert from 'node:assert/strict';
import {nativeWorkspaceRun} from '../j5/native-target.mjs';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { freeGiB } from '../j1-a/inputs.mjs';
import { authAcl, authLogin, bootstrap, closeTransport, issuer, literal, localBridge } from '../j1-a/sql.mjs';
import { assertListenerOwner, child, dbTarget, freePort, portClosed, stopChild } from '../j1-a/target.mjs';
import {j6NativeRun} from '../j6/native-target.mjs';
import { legacyCompatibilitySql, legacyFileObserveSql, legacyFileSql, legacyObserveSql, legacySeedSql, verifyLegacyFiles, verifyLegacyUpgrade } from './legacy.mjs';
import { directoryQuery, readDirectory, upgradeObserver } from './directory.mjs';
import { resolveRename } from './install-plan.mjs';
import { stageStockStorage } from './stock-storage.mjs';

export const storageLogin = 'supabase_storage_admin';
export const storageRole = 'ecv_s49_storage_service';
const fixtureLogins = ['postgres', authLogin, storageLogin, 'ecv_s3_internal_api_login', 'ecv_s3_registration_login'];
const databases = ['postgres', 'ecv_s49_r02', 'ecv_s411_local'];
export const limits = Object.freeze({
  normal: Object.freeze({ installSql: 29, observeSql: 56, maintenanceSql: 16, storageHealth: 60 }),
  close: Object.freeze({ observeSql: 4, maintenanceSql: 4 }),
  seconds: Object.freeze({ normal: 900, close: 600 }),
});

export const fixtureCloseSql = `DO $close$ DECLARE fixture text; BEGIN
      FOREACH fixture IN ARRAY ARRAY[${fixtureLogins.map(literal).join(',')}] LOOP
        IF EXISTS(SELECT FROM pg_roles WHERE rolname=fixture) THEN EXECUTE format('ALTER ROLE %I NOLOGIN',fixture); END IF;
      END LOOP;
      END $close$;`;
export const stockBootstrapSql = `BEGIN;
        CREATE ROLE ${storageRole} NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        CREATE ROLE ${storageLogin} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
        GRANT anon,authenticated TO ${storageLogin};
        GRANT ${storageRole} TO ${storageLogin} WITH INHERIT FALSE,SET TRUE;
        CREATE SCHEMA storage AUTHORIZATION ${storageLogin}; COMMIT;`;
export const authMigrationEnv = target => ({
        GOTRUE_JWT_SECRET: randomBytes(32).toString('hex'), GOTRUE_JWT_ISSUER: issuer, GOTRUE_DB_DRIVER: 'postgres',
        DB_NAMESPACE: 'auth', DATABASE_URL: target.dsn(authLogin), API_EXTERNAL_URL: 'http://127.0.0.1:1',
        GOTRUE_SITE_URL: 'http://127.0.0.1:1', GOTRUE_DISABLE_SIGNUP: 'true', GOTRUE_API_HOST:'127.0.0.1', PORT:'1',
      });
export const stockMigrationEnv = (target, database, run, port) => ({
        NODE_ENV: 'production', VERSION: '1.98.0', SERVER_HOST: '127.0.0.1', SERVER_PORT: String(port), TENANT_ID: run,
        DATABASE_URL: target.dsn(storageLogin, database), DATABASE_APPLICATION_NAME: run,
        DB_INSTALL_ROLES: 'false', DB_SUPER_USER: storageLogin, DB_SERVICE_ROLE: storageRole, DB_ALLOW_MIGRATION_REFRESH: 'false',
        AUTH_JWT_SECRET: randomBytes(32).toString('hex'), STORAGE_BACKEND: 'file',
        STORAGE_FILE_BACKEND_PATH: join(target.root, 'objects'), GLOBAL_S3_BUCKET: run,
        STORAGE_VERSIONING_ENABLED: 'true', FILE_SIZE_LIMIT: '5242880', LOGFLARE_ENABLED: 'false', PG_QUEUE_ENABLE: 'false',
        S3_PROTOCOL_ENABLED: 'false', VECTOR_ENABLED: 'false', VECTOR_STORE_MIGRATIONS_ENABLED: 'false', ICEBERG_ENABLED: 'false',
        TRACING_ENABLED: 'false', OTEL_METRICS_ENABLED: 'false', PROMETHEUS_METRICS_ENABLED: 'false',
      });

export function profileLimits(profile) {
  const observeSql = { empty: 56, legacy: 80, 'recovery-source': 88, 'recovery-restore': 56 }[profile];
  assert.ok(observeSql, 'J2_PROFILE_BUDGET');
  return { ...limits, normal: { ...limits.normal, observeSql } };
}

export function operationMeter(budget, counts, clock, allowed) {
  return (phase, phaseStart, kind) => {
    if (phase === 'normal') assert.ok(allowed(), 'J2_LOCAL_STOP');
    assert.ok(clock() - phaseStart < budget.seconds[phase] * 1000, 'J2_TIME_STOP');
    const used = counts[phase][kind] ?? 0;
    assert.ok(used < budget[phase][kind], 'J2_BUDGET_STOP');
    counts[phase][kind] = used + 1;
  };
}

const closedCatalog = legacy => `SELECT json_build_object(
 'business',EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready),
 'textOutbox',EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
   AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled),
 'files',EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled),
 'history',EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification),
 'publication',EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled),
 'share',EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled),
 'ai',EXISTS(SELECT FROM site_private.s412_ai_runtime WHERE singleton AND NOT enabled),
 'objects',cardinality(ARRAY[
   'site_private.resume_text_record_ids'::regclass,'site_private.publication_outbox'::regclass,
   'site_private.s49_ready_files'::regclass,'site_private.s49_native_leases'::regclass,
   'site_private.s410_history_grants'::regclass,'site_private.s411_snapshot_text'::regclass,
   'site_private.pdf_share_receipts'::regclass,'site_private.s412_ai_receipts'::regclass])=8,
 'functions',cardinality(ARRAY[
   'site_api.s49_private_text(text,jsonb)'::regprocedure,'site_api.s410_read_history(text,jsonb)'::regprocedure,
   'site_api.s411_owner_publication(uuid,text,jsonb)'::regprocedure,'site_api.s411_share_owner(text,text,text)'::regprocedure,
   'site_api.s412_ai_admission(text,jsonb)'::regprocedure])=5,
 'rls',(SELECT count(*)>=30 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class c
   WHERE c.relnamespace IN ('site_data'::regnamespace,'site_private'::regnamespace) AND c.relkind IN ('r','p')),
 'acl',NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN pg_roles r WHERE p.pronamespace='site_api'::regnamespace
   AND r.rolname IN ('anon','authenticated','authenticator','service_role') AND has_function_privilege(r.oid,p.oid,'EXECUTE'))
   AND NOT has_function_privilege('anon','public.read_public_text(text,text)','EXECUTE'),
 'ordinaryDataAcl',NOT EXISTS(SELECT FROM pg_class c CROSS JOIN pg_roles r WHERE c.relkind IN ('r','p')
   AND c.relnamespace IN ('site_data'::regnamespace,'site_private'::regnamespace)
   AND r.rolname IN ('anon','authenticated','authenticator','service_role') AND
     (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),
 'storage',NOT EXISTS(SELECT FROM storage.objects)
   AND NOT EXISTS(SELECT FROM storage.buckets WHERE public OR id<>'users-site-assets-private')
   AND NOT has_table_privilege('authenticated','storage.objects','UPDATE,DELETE')
   AND (SELECT count(*) FROM pg_policy WHERE polrelid='storage.objects'::regclass)>=7
   AND (SELECT count(*) FROM pg_class WHERE oid IN ('storage.buckets'::regclass,'storage.objects'::regclass) AND relrowsecurity)=2,
 'dataScope',(SELECT count(*) FROM auth.users)=${legacy ? 2 : 0} AND NOT EXISTS(SELECT FROM auth.sessions)
   AND (SELECT count(*) FROM site_data.sites)=${legacy ? 2 : 0} AND NOT EXISTS(SELECT FROM site_private.proof_generations)
   AND NOT EXISTS(SELECT FROM site_private.business_session_grants)
   AND NOT EXISTS(SELECT FROM site_private.s49_native_runs) AND NOT EXISTS(SELECT FROM s49_bootstrap.scopes)
   AND NOT EXISTS(SELECT FROM site_private.publication_outbox)
   AND NOT EXISTS(SELECT FROM site_private.s411_publication_grants)
   AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants)
   AND NOT EXISTS(SELECT FROM site_private.s412_ai_receipts));`;

export function nativeInstallDriver({ run, inputs, stock, save, interrupted, legacy = false, recoveryTools, directory, takeRecovery,
  j4Target, takeJ4, j5Target = false, takeJ5, j6aTarget = false, takeJ6A, businessRecoverySource = false, clock = () => performance.now() }) {
  const j4Foundation=j4Target!==undefined;
  assert.equal(j4Foundation,/^j4-/.test(run),'J4_FOUNDATION_PROFILE');
  assert.equal(j5Target,nativeWorkspaceRun.test(run),'J5_FOUNDATION_PROFILE');
  assert.ok(!j5Target||!legacy&&!recoveryTools&&!directory&&!j4Foundation,'J5_FOUNDATION_OPTIONS');
  assert.ok(takeJ5===undefined||j5Target&&typeof takeJ5==='function','J5_FOUNDATION_METER');
  assert.equal(j6aTarget,j6NativeRun.test(run),'J6_A_FOUNDATION_PROFILE');
  assert.ok(!j6aTarget||!j4Foundation&&!j5Target&&!legacy&&!recoveryTools&&!directory,'J6_A_FOUNDATION_OPTIONS');
  assert.ok(takeJ6A===undefined||j6aTarget&&typeof takeJ6A==='function','J6_A_FOUNDATION_METER');
  if(j4Foundation){
    assert.ok(['source','restore'].includes(j4Target)&&!legacy&&!recoveryTools&&!directory&&typeof takeJ4==='function',
      'J4_FOUNDATION_OPTIONS');
    assert.match(run,j4Target==='restore'?/^j4-[0-9a-f]{16}-restore$/:/^j4-[0-9a-f]{16}$/,'J4_FOUNDATION_MARKER');
  }
  assert.ok(takeRecovery===undefined||recoveryTools&&!legacy&&!j4Foundation&&!j5Target&&!j6aTarget&&
    typeof takeRecovery==='function'&&/^j2-a-[0-9a-f]{16}$/.test(run),'J2_C2_RESTORE_METER');
  assert.ok(!businessRecoverySource||j6aTarget&&run.startsWith('j6-c-'),'J2_C2_SOURCE_ROLE_SCOPE');
  const scopedRecovery=businessRecoverySource||takeRecovery!==undefined;
  const jointRun=j4Target==='restore'?run.slice(0,-'-restore'.length):run;
  let foundationWitness;

  let phase = 'normal', phaseStart = clock(), database = 'postgres', storage, port, pinned, stage, pendingRename;
  let legacySitesBefore, legacyFilesBefore;
  const applied = [];
  const counts = { normal: {}, close: {} };
  const profile = recoveryTools ? (legacy ? 'recovery-source' : 'recovery-restore') : (legacy ? 'legacy' : 'empty');
  const budget = profileLimits(profile);
  const meter = operationMeter(budget, counts, clock, () => !interrupted() && freeGiB('/private/tmp') >= 6);
  const charge = kind => {
    meter(phase, phaseStart, kind);
    const takeNative=j4Foundation?takeJ4:j5Target?takeJ5:takeJ6A??takeRecovery;
    if(takeNative){
      if(kind==='storageHealth')takeNative({storage:1});
      else takeNative({sql:1,...(phase==='close'&&kind==='maintenanceSql'?{safetyMutations:1}:{})});
    }
  };
  const target = dbTarget(run, { ...inputs.binding.tools, ...recoveryTools }, { sql: () => charge('observeSql') },
    { businessRestore: takeRecovery!==undefined });
  const dedicatedFoundation=j4Foundation||j5Target||j6aTarget;
  const observedIdentity=dedicatedFoundation||takeRecovery?`AND current_setting('port')=${literal(String(target.port))} AND current_setting('server_version_num')='170012'
    AND current_setting('data_directory')=${literal(target.data)}`:'';
  function query(db, sql, { role, kind = 'maintenanceSql', settings } = {}) {
    charge(kind);
    return target.queryDatabase(db, sql, role, settings);
  }
  function observe(db, sql) {
    return JSON.parse(query(db, 'BEGIN READ ONLY;\n' + sql + '\nROLLBACK;', { kind: 'observeSql' }));
  }
  function pin(db) {
    assert.ok(databases.includes(db), 'J2_DATABASE_SCOPE');
    const value = observe(db, `SELECT json_build_object(
      'database',current_database(),'run',current_setting('j1a.run'),
      'local',inet_server_addr() IS NULL AND current_setting('listen_addresses')=''
        AND current_setting('unix_socket_directories')=${literal(target.socket)} ${observedIdentity}
        AND current_user='supabase_admin' AND session_user=current_user
        AND EXISTS(SELECT FROM pg_roles WHERE oid=10 AND rolname=current_user AND rolsuper),
      'identity',encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||
       (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex'));`);
    assert.deepEqual(value, { database: db, run, local: true, identity: pinned }, 'J2_TARGET_PIN');
    return value;
  }
  function observeDirectory(sequences) {
    assert.ok(directory, 'J2_DIRECTORY_NOT_BOUND');
    const { expected, query: sql } = directoryQuery(directory.sql, { database, run, identity: pinned, socket: target.root }, sequences);
    charge('observeSql');
    if (sequences) {
      charge('observeSql'); // Generate quoted state query from the sequence catalog.
      charge('observeSql'); // Read exact last_value and is_called.
    }
    const output = target.queryDatabase(database, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n'
      + sql + '\nROLLBACK;', 'supabase_admin', {}, true);
    return readDirectory(output, expected, sequences);
  }
  const record = directory ? (label, payload) => {
    const proof = directory.record(label, payload);
    directory.proofs[label] = proof;
    save({ directoryProofs: { ...directory.proofs } });
  } : undefined;
  const observeUpgrade = legacy && directory
    ? upgradeObserver(directory.policy, directory.stages, observeDirectory, record) : undefined;
  function closeFixtureLogins() {
    const closeAuth=dedicatedFoundation||scopedRecovery?`ALTER ROLE ${authLogin} NOCREATEROLE PASSWORD NULL;`:'';
    const closeRecovery=scopedRecovery?'ALTER ROLE postgres NOCREATEROLE;':'';
    query(database,[fixtureCloseSql,closeAuth,closeRecovery].join('\n'));
  }
  function observePendingRename() {
    const candidate = pendingRename;
    const observed = observe('template1', `SELECT coalesce(json_agg(json_build_object('database',d.datname,'identity',
      encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||d.oid::text,'UTF8')),'hex'))),'[]'::json)
      FROM pg_database d WHERE d.datname IN (${literal(candidate.from)},${literal(candidate.to)})
      AND current_setting('j1a.run')=${literal(run)}
      AND current_setting('unix_socket_directories')=${literal(target.socket)}
      AND inet_server_addr() IS NULL AND current_setting('listen_addresses')='';`);
    database = resolveRename(candidate, observed);
    save({ database, renameInFlight: null, renameObservation: { ...candidate, observed: database } });
    pendingRename = undefined;
  }
  function restoreFoundation(stageBackup) {
    assert.ok(recoveryTools && !legacy && database === 'ecv_s49_r02', 'J2_RECOVERY_DESTINATION');
    const copy = join(target.root, 'restore.dump');
    charge('maintenanceSql');
    stageBackup(copy);
    save({ restoreInFlight: true });
    try {
      target.recoveryCommand('pg_restore', database,
        ['--single-transaction', '--exit-on-error', '--clean', '--if-exists', copy]);
    } catch { throw Error('J2_RESTORE_UNKNOWN'); }
    save({ restoreInFlight: false });
  }
  return {
    start() {
      save({ targetRoot: target.root });
      stage = stageStockStorage(stock, join(target.root, 'stock-storage'));
      pinned = target.start();
      if(takeRecovery)mkdirSync(join(target.root,'objects'),{mode:0o700});
      save({ targetIdentity: pinned });
    },
    pin,
    observeUpgrade,
    captureDirectory: observeDirectory,
    recordDirectory: record,
    checkpoint(id) {
      applied.push(id);
      save({ database, applied: [...applied], counts: structuredClone(counts) });
    },
    bootstrapAuth() {
      query(database, 'BEGIN;\n' + bootstrap + '\nCOMMIT;');
      charge('maintenanceSql');
      target.execute('auth', ['migrate'], { env: authMigrationEnv(target) });
      query(database, 'BEGIN;\n' + authAcl + '\nCOMMIT;');
    },
    grantFoundationUsage() { query(database, 'GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;'); },
    grantRuntimeObservation() { query(database, 'GRANT SELECT ON site_private.business_runtime TO postgres;'); },
    async installLocalAuthBridge(entries) {
      if(dedicatedFoundation){
        const {closedTransport}=await import('../j3-j4/closed-transport.mjs');
        const bridge=closedTransport(entries,jointRun,target.socket,j4Target);
        query(database,bridge.sql);
        save({closedAuthBridge:bridge.sha256});
      }else query(database,localBridge(entries,legacy?'j2-b':'j2-a'));
    },
    seedLegacySites() {
      assert.ok(legacy && database === 'postgres');
      query(database, legacySeedSql(run));
      legacySitesBefore = observe(database, legacyObserveSql);
      save({ legacySitesBefore });
    },
    seedLegacyFileReferences() {
      assert.ok(legacy && database === 'ecv_s49_r02');
      query(database, legacyFileSql(run));
      legacyFilesBefore = observe(database, legacyFileObserveSql);
      save({ legacyFilesBefore });
    },
    verifyLegacyEvidence() {
      assert.ok(legacy && database === 'ecv_s49_r02');
      const legacySitesAfter = observe(database, legacyObserveSql);
      const legacyFilesAfter = observe(database, legacyFileObserveSql);
      verifyLegacyUpgrade(legacySitesBefore, legacySitesAfter);
      verifyLegacyFiles(legacyFilesBefore, legacyFilesAfter);
      assert.equal(observe(database, legacyCompatibilitySql), true, 'J2_LEGACY_ENCODINGS_CHANGED');
      save({ legacySitesAfter, legacyFilesAfter });
    },
    closeFoundationTransport() { query(database, closeTransport); },
    activeClients(db) {
      return observe(db, `SELECT to_json(count(*)) FROM pg_stat_activity
        WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid();`);
    },
    rename(from, to, identity) {
      assert.ok(from === database && identity.identity === pinned && databases.includes(to) && to !== from, 'J2_RENAME_SCOPE');
      charge('maintenanceSql');
      pendingRename = { from, to, identity: pinned };
      save({ renameInFlight: pendingRename });
      try {
        target.queryDatabase('template1', `DO $guard$ BEGIN IF current_setting('j1a.run') IS DISTINCT FROM ${literal(run)}
        OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>'' OR
        current_setting('unix_socket_directories') IS DISTINCT FROM ${literal(target.socket)} OR
        (SELECT encode(sha256(convert_to((SELECT system_identifier::text FROM pg_control_system())||'/'||d.oid::text,'UTF8')),'hex')
         FROM pg_database d WHERE d.datname=${literal(from)}) IS DISTINCT FROM ${literal(pinned)}
        ${dedicatedFoundation?`OR current_setting('port')<>${literal(String(target.port))} OR current_setting('data_directory')<>${literal(target.data)}`:''}
        OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=${literal(from)} AND backend_type='client backend')
        THEN RAISE EXCEPTION 'J2_RENAME_TARGET'; END IF; END $guard$;
        ALTER DATABASE ${from} RENAME TO ${to};`);
        database = to;
        pin(database);
        save({ database, renameInFlight: null });
        pendingRename = undefined;
      } catch { throw Error('J2_RENAME_UNKNOWN'); }
    },
    async installStockStorage() {
      assert.equal(database, 'ecv_s49_r02');
      query(database, stockBootstrapSql);
      port = j4Foundation?19443:await freePort();
      if(j4Foundation)assert.ok(await portClosed(port),'J4_FOUNDATION_STORAGE_PORT_BUSY');
      storage = await child({ path: stage.node }, stage.cwd, [stage.entry],
        {...stockMigrationEnv(target,database,jointRun,port),...(dedicatedFoundation?{TUS_USE_FILE_VERSION_SEPARATOR:'false'}:{})},'storage');
      try {
        let healthy = false;
        for (let i = 0; i < limits.normal.storageHealth; i++) {
          assert.ok(storage.exitCode === null && storage.signalCode === null, 'J2_STORAGE_EXITED');
          if(!j4Foundation)charge('storageHealth');
          try { assertListenerOwner(storage,port); }
          catch { await wait(150); continue; }
          if(j4Foundation)charge('storageHealth');
          try {
            const response = await fetch('http://127.0.0.1:' + port + '/status', { redirect: 'error', signal: AbortSignal.timeout(400) });
            await response.body?.cancel();
            healthy = response.status === 200;
          } catch { /* Watch only the owned child's bounded readiness window. */ }
          if (healthy) break;
          await wait(150);
        }
        assert.ok(healthy, 'J2_STORAGE_NOT_READY');
        assert.equal(observe(database, `SELECT to_json((SELECT count(*) FROM storage.migrations)>0
          AND NOT EXISTS(SELECT FROM storage.objects) AND NOT EXISTS(SELECT FROM storage.buckets)
          AND (SELECT count(*) FROM pg_class WHERE relrowsecurity AND oid IN ('storage.buckets'::regclass,'storage.objects'::regclass))=2);`), true);
      } finally { await stopChild(storage); }
      assert.ok(await portClosed(port), 'J2_STORAGE_LISTENER_SURVIVED');
    },
    install(entry) {
      assert.equal(entry.database, database);
      charge('installSql');
      save({ installInFlight: entry.id });
      try { target.queryDatabase(database, entry.sql, entry.role, entry.settings); }
      catch { throw Error('J2_INSTALL_UNKNOWN'); }
      save({ installInFlight: null });
    },
    observeClosed(db) {
      assert.equal(db, database);
      closeFixtureLogins();
      const catalog = observe(db, closedCatalog(legacy));
      assert.ok(Object.keys(catalog).length >= 14 && Object.values(catalog).every(Boolean), 'J2_CLOSED_CATALOG');
      save({ closedCatalog: catalog });
      if(dedicatedFoundation){
        const closed=observe(db,`SELECT json_build_object(
          'pinnedProject',(SELECT project_ref=${literal('isolated-users')} AND auth_issuer=${literal(issuer)} FROM site_private.business_runtime),
          'authLoginClosed',(SELECT NOT rolcanlogin AND NOT rolcreaterole FROM pg_roles WHERE rolname=${literal(authLogin)}),
          'zeroRefreshTokens',NOT EXISTS(SELECT FROM auth.refresh_tokens),
          'zeroStorageClients',NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()),
          'zeroFileBuckets',NOT EXISTS(SELECT FROM storage.buckets));`);
        assert.deepEqual(closed,{pinnedProject:true,authLoginClosed:true,zeroRefreshTokens:true,zeroStorageClients:true,zeroFileBuckets:true},
          'JOINT_FOUNDATION_CLOSED_WITNESS');
        foundationWitness={identity:pinned,database,catalog,closed};
        save(j6aTarget?{j6aClosed:foundationWitness}:j5Target?{j5Closed:foundationWitness}:{j4Closed:foundationWitness});
      }
    },
    ...(dedicatedFoundation?{closedFoundation(){
      assert.ok(phase==='normal'&&foundationWitness,'JOINT_FOUNDATION_NOT_VERIFIED');
      return {...foundationWitness,target,stage};
    }}:{}),
    recoveryPin() {
      assert.ok(recoveryTools && database === 'ecv_s49_r02', 'J2_RECOVERY_SCOPE');
      return pin(database);
    },
    captureRecovery() {
      assert.ok(recoveryTools && legacy && legacySitesBefore && legacyFilesBefore, 'J2_RECOVERY_SOURCE');
      const sites = observe(database, legacyObserveSql);
      const fileRefs = observe(database, legacyFileObserveSql);
      verifyLegacyUpgrade(legacySitesBefore, sites);
      verifyLegacyFiles(legacyFilesBefore, fileRefs);
      return { sites, fileRefs };
    },
    dumpFoundation() {
      assert.ok(recoveryTools && legacy && database === 'ecv_s49_r02', 'J2_RECOVERY_SOURCE');
      const backup = join(target.root, 'foundation.dump');
      charge('maintenanceSql');
      writeFileSync(backup, '', { flag: 'wx', mode: 0o600 });
      target.recoveryCommand('pg_dump', database, ['--format=custom', '--file=' + backup]);
      return backup;
    },
    restoreFoundation,
    completeRecoveryDestination({jointMedia=false}={}){
      assert.ok(recoveryTools&&!legacy&&database==='ecv_s49_r02'&&/^j2-a-[0-9a-f]{16}$/.test(run),
        'J2_C2_RESTORE_DESTINATION');
      const recoveryPin=()=>pin(database);
      const assertEmptyClosed=()=>{
        recoveryPin();
        const catalog=observe(database,closedCatalog(false));
        assert.ok(Object.keys(catalog).length>=14&&Object.values(catalog).every(Boolean),'J2_C2_RESTORE_NOT_EMPTY');
        assert.equal(observe(database,`SELECT to_json(
          NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid())
          AND NOT EXISTS(SELECT FROM auth.refresh_tokens)
          AND NOT EXISTS(SELECT FROM site_private.s49_ready_files)
          AND NOT EXISTS(SELECT FROM site_private.pdf_shares)
          AND NOT EXISTS(SELECT FROM site_private.s412_ai_grants WHERE revoked_at IS NULL)
          AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(authLogin)} AND (rolcanlogin OR rolcreaterole)));`),true,
          'J2_C2_RESTORE_AUTHORITY');
      };
      function stagedRestore(stageBackup){
        assertEmptyClosed();
        if(jointMedia){
          query(database,`BEGIN;
            DO $closed$ BEGIN
              IF to_regrole('ecv_j6_media_reader') IS NOT NULL THEN RAISE insufficient_privilege; END IF;
            END $closed$;
            CREATE ROLE ecv_j6_media_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
            COMMIT;`);
        }
        restoreFoundation(stageBackup);
      }
      return {target,recoveryPin,assertEmptyClosed,restoreFoundation:stagedRestore,
        observe:statement=>query(database,statement,{kind:'observeSql'})};
    },
    verifyRecovery({ sites, fileRefs }) {
      assert.ok(recoveryTools && !legacy, 'J2_RECOVERY_DESTINATION');
      const catalog = observe(database, closedCatalog(true));
      assert.ok(Object.values(catalog).every(Boolean), 'J2_RECOVERY_CLOSED_CATALOG');
      verifyLegacyUpgrade(sites, observe(database, legacyObserveSql));
      verifyLegacyFiles(fileRefs, observe(database, legacyFileObserveSql));
      assert.equal(observe(database, legacyCompatibilitySql), true, 'J2_LEGACY_ENCODINGS_CHANGED');
      save({ restoredCatalog: catalog, sourceRowsMatched: true });
    },
    async close(succeeded) {
      phase = 'close'; phaseStart = clock();
      const failures = [];
      const attempt = async (id, action) => { try { await action(); } catch { failures.push(id); } };
      await attempt('stop-storage', () => stopChild(storage));
      if (pinned) {
        if (pendingRename) await attempt('recover-database-alias', observePendingRename);
        if (!pendingRename) {
          await attempt('revoke-fixture-logins', closeFixtureLogins);
          await attempt('independent-closed-observation', () => {
            pin(database);
            const closed = observe(database, `SELECT to_json(
              NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN (${fixtureLogins.map(literal).join(',')})
                AND (rolcanlogin ${takeRecovery?'OR rolcreaterole':''}))
              AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`);
            assert.equal(closed, true);
          });
        }
      }
      await attempt('stop-postgres', target.stop);
      await attempt('listener', async () => { assert.ok(port === undefined || await portClosed(port)); });
      if (succeeded && failures.length === 0) await attempt('remove-target', target.remove);
      return { verified: failures.length === 0, failures, counts: structuredClone(counts) };
    },
  };
}
