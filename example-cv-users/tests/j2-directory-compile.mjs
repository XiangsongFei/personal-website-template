// Offline reference for the exact per-SQL directory contract. No identities,
// business fixtures, HTTP servers, signed approvals or real J2 runner.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { app, checkedFile, nativeBinaries, safeEnv } from '../scripts/j1-a/inputs.mjs';
import { dbTarget } from '../scripts/j1-a/target.mjs';
import { authAcl, bootstrap, closeTransport, localBridge } from '../scripts/j1-a/sql.mjs';
import { directoryDiff, directoryQuery, readDirectory, transitionEvidence } from '../scripts/j2/directory.mjs';
import { loadInstallPlan } from '../scripts/j2/install-plan.mjs';
import { authMigrationEnv, fixtureCloseSql, stockBootstrapSql, stockMigrationEnv } from '../scripts/j2/native.mjs';
import { recoveryTools } from '../scripts/j2/native-recovery.mjs';
import { stockStorageInputs } from '../scripts/j2/stock-storage.mjs';

const root = join(app, '.runtime/s3-s4-joint/J2');
const config = JSON.parse(checkedFile(join(root, 'inputs-legacy.json')));
const observer = readFileSync(join(app, 'scripts/j2/directory.sql'), 'utf8');
const plan = loadInstallPlan(config);
const stock = stockStorageInputs(config.storageSource);
const mode = process.argv[2];
assert.ok(mode === 'transitions' || mode === 'parity');
const tools = nativeBinaries(config.tools);
Object.assign(tools, recoveryTools(tools.psql));
const diskBytes = target => Number(execFileSync('/usr/bin/du', ['-sk', target.root], { encoding: 'utf8' }).split(/\s/)[0]) * 1024;

function compile(log, profile = 'j2-b') {
  // The closed local SQL bridge checks this syntactic marker even in a fixture.
  const run = profile + '-' + randomBytes(8).toString('hex');
  const target = dbTarget(run, tools, { sql() {} });
  let identity, db = 'postgres';
  const query = (sql, role, settings) => target.queryDatabase(db, sql, role, settings);
  const observe = sequences => {
    const { expected, query: statement } = directoryQuery(observer, { run, identity, database: db, socket: target.root }, sequences);
    return readDirectory(target.queryDatabase(db, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n'
      + statement + '\nROLLBACK;', 'supabase_admin', {}, true), expected, sequences);
  };
  try {
    identity = target.start();
    if (profile === 'j2-a') query('CREATE TABLE public.oid_shift (id int); DROP TABLE public.oid_shift;');
    query('BEGIN;\n' + bootstrap + '\nCOMMIT;');
    target.execute('auth', ['migrate'], { env: authMigrationEnv(target) });
    query('BEGIN;\n' + authAcl + '\nCOMMIT;');
    for (const entry of plan.entries) {
      if (db !== entry.database) {
        target.queryDatabase('template1', 'ALTER DATABASE ' + db + ' RENAME TO ' + entry.database + ';');
        db = entry.database;
      }
      if (entry.requires.includes('local-auth-bridge')) {
        query(localBridge(plan.entries.slice(0, 7), profile));
        log('legacy-baseline', observe(false));
      }
      if (entry.requires.includes('stock-storage-schema')) {
        query(stockBootstrapSql);
        const work = join(target.root, 'stock-migration');
        mkdirSync(work, { mode: 0o700 });
        symlinkSync(join(stock.source, 'migrations'), join(work, 'migrations'));
        const node = join(stock.source, 'toolchain/node-v26.13.1-darwin-arm64/bin/node');
        const entry = join(stock.source, 'dist/internal/database/migrations/migrate.js');
        const source = `const {runMigrationsOnTenant}=require(${JSON.stringify(entry)});
          runMigrationsOnTenant({databaseUrl:process.env.DATABASE_URL,tenantId:process.env.TENANT_ID})
            .then(()=>process.exit(0),error=>{console.error(error.message);process.exit(1);});`;
        execFileSync(node, ['-e', source], { cwd: work, env: { ...safeEnv, ...stockMigrationEnv(target, db, run, 1) }, timeout: 60_000 });
        log('stock-storage-schema', observe(false));
      }
      query(entry.sql, entry.role, entry.settings);
      if (entry.id.startsWith('20261107180504_')) query('GRANT USAGE ON SCHEMA site_data,site_private,site_api TO postgres;');
      if (entry.id.startsWith('20261109104800_')) query('GRANT SELECT ON site_private.business_runtime TO postgres;');
      if (plan.entries.indexOf(entry) >= 7) log(entry.id, observe(false));
      if (entry.id === '03-introduction-receipt.sql') {
        query(closeTransport);
        log('close-foundation-transport', observe(false));
      }
      if (entry.id.startsWith('s49/01-')) log('legacy-file-references', observe(false));
    }
    query(fixtureCloseSql);
    const final = observe(false);
    log('closed-directory', final);
    return { target, observe, query };
  } catch (error) {
    target.stop();
    target.remove();
    throw error;
  }
}

const phases = [];
let prior;
const log = (step, snapshot) => {
  if (prior) phases.push(transitionEvidence(step, prior, snapshot));
  else phases.push({ step, sha256: snapshot.sha256 });
  prior = snapshot;
  console.error(step, snapshot.sha256, JSON.stringify(snapshot.counts));
};
let source, restore;
try {
  source = compile(log);
  if (mode === 'transitions') {
    console.log(JSON.stringify({ installPlan: plan.sha256, storageArchive: stock.binding.archiveSha, phases }, null, 2));
  } else {
    const backup = join(source.target.root, 'schema-fixture.dump');
    source.query(`SELECT format('SELECT pg_catalog.setval(%L::regclass, 23, false);', format('%I.%I', n.nspname, c.relname))
      FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      ORDER BY n.nspname,c.relname LIMIT 1
      \\gexec`);
    const before = source.observe(true);
    assert.ok(before.rows.some(([kind,, state]) => kind === 'sequenceState'
      && state.lastValue === '23' && state.isCalled === false));
    source.target.recoveryCommand('pg_dump', 'ecv_s49_r02', ['--format=custom','--file=' + backup]);
    source.target.stop();
    restore = compile(() => {}, 'j2-a');
    restore.target.recoveryCommand('pg_restore', 'ecv_s49_r02',
      ['--single-transaction','--exit-on-error','--clean','--if-exists',backup]);
    const after = restore.observe(true);
    const diff = directoryDiff(before, after);
    assert.equal(diff.length, 0, 'OFFLINE_DIRECTORY_RESTORE_PARITY');
    const fixtureAllocatedBytes = { source: diskBytes(source.target), restore: diskBytes(restore.target) };
    restore.query(`CREATE FUNCTION public.directory_event_fixture() RETURNS event_trigger LANGUAGE plpgsql AS $fn$ BEGIN END; $fn$;
      CREATE EVENT TRIGGER directory_event_fixture ON ddl_command_end EXECUTE FUNCTION public.directory_event_fixture();
      ALTER EVENT TRIGGER directory_event_fixture DISABLE;
      CREATE PUBLICATION directory_table_fixture FOR TABLE site_data.sites (id) WHERE (id IS NOT NULL);
      CREATE PUBLICATION directory_schema_fixture FOR TABLES IN SCHEMA site_private;
      GRANT SET ON PARAMETER session_replication_role TO authenticated;`);
    const drift = directoryDiff(after, restore.observe(true));
    const expectedAuthority = {
      eventTrigger: drift.some(({ kind, key, after }) => kind === 'eventTrigger' && key[0] === 'directory_event_fixture' && after[0].enabled === 'D'),
      publication: drift.some(({ kind, key }) => kind === 'publication' && key[0] === 'directory_table_fixture'),
      publicationTable: drift.some(({ kind, key, after }) => kind === 'publicationTable' && key[0] === 'directory_table_fixture'
        && after[0]?.filterSha && after[0].columns.join() === 'id'),
      publicationSchema: drift.some(({ kind, key }) => kind === 'publicationSchema' && key.join() === 'directory_schema_fixture,site_private'),
      parameterAcl: drift.some(({ kind, key, after }) => kind === 'acl' && key.join() === 'parameter,session_replication_role'
        && after[0].some(([, grantee, privilege]) => grantee === 'authenticated' && privilege === 'SET')),
    };
    assert.ok(Object.values(expectedAuthority).every(Boolean), 'OFFLINE_DIRECTORY_AUTHORITY_DRIFT');
    console.log(JSON.stringify({ before: before.sha256, after: after.sha256, diff, scope: before.schemas,
      counts: before.counts, fixtureAllocatedBytes, expectedAuthority }, null, 2));
  }
} finally {
  for (const entry of [restore, source]) {
    if (entry) { entry.target.stop(); entry.target.remove(); }
  }
}
