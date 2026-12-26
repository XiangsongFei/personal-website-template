import { sql } from './install.mjs';

// Offline rehearsal only. Apply the same guarded functions as a clean install,
// without recreating the schema or rewriting any saved criteria or receipts.
export async function upgradeMatching(db) {
  const routines = ['01-requirements', '02-jobs', '03-results'].map((name) => {
    const source = sql(name);
    const start = source.indexOf('CREATE FUNCTION ');
    const end = source.lastIndexOf('COMMIT;');
    if (start < 0 || end < start || source.slice(end).trim() !== 'COMMIT;')
      throw Error('Unexpected migration layout');
    return source
      .slice(start, end)
      .replaceAll('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ');
  });
  await db.sql(`BEGIN;
 SET LOCAL search_path=pg_catalog;
 SET LOCAL lock_timeout='2s';
 SET LOCAL ecv.s11_target='offline-match';
 DO $$BEGIN
 IF current_user<>'postgres' OR current_database()<>'ecv_s49_r02' OR inet_server_addr() IS NOT NULL
 OR current_setting('listen_addresses')<>'' OR NOT EXISTS(SELECT FROM matching.runtime WHERE NOT enabled FOR UPDATE)
 OR to_regprocedure('site_api.match_results(jsonb)') IS NULL THEN RAISE insufficient_privilege; END IF;
 END $$;
 ALTER TABLE matching.jobs ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '' CHECK(char_length(name)<=80 AND name !~ '[[:cntrl:]]');
 GRANT UPDATE(name) ON matching.jobs TO s9_writer;
 ${routines.join('\n')}
 COMMIT;`);
}
