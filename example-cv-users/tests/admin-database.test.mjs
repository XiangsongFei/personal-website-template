import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {adminOverlay,renderAdminDatabase} from '../scripts/s36-hosted/render-admin-database.mjs';
import {TARGET} from '../lib/config.ts';

const legacy=readFileSync(new URL('../supabase/candidates/goal-c-hosted-text/platform-rls-acl.sql',import.meta.url),'utf8');
const baseline="project_ref = '"+TARGET+"' AND current_setting('server_version_num') <> '170012'\n";

test('admin render rejects another project, another server version and changed templates',()=>{
  assert.throws(()=>renderAdminDatabase({projectRef:'a'.repeat(20),serverVersionNum:170012}),/Unexpected admin database/);
  assert.throws(()=>renderAdminDatabase({projectRef:TARGET,serverVersionNum:170011}),/Unexpected admin database/);
  for(const sql of [legacy,baseline,baseline+legacy+legacy,baseline+legacy.replace('REVOKE','GRANT'),
    baseline.replace('170012','170011')+legacy])assert.throws(()=>adminOverlay(sql),/Unexpected admin overlay/);
});

test('admin default ACL profile pins the platform function, preserves revocation and RLS canary',()=>{
  const sql=adminOverlay(baseline+legacy);
  for(const required of ["p.proacl IS NULL","p.prosecdef","p.proowner='postgres'::regrole",
    "e.evtname='ensure_rls'","p.proconfig=ARRAY['search_path=pg_catalog']","p.prorettype='event_trigger'::regtype",
    "325ae266d9b166715ef5230ceaf7ff9d523e483cf5610dfb9779ab3f183f4af9",
    "REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC;",
    "AND relrowsecurity","ROLLBACK TO SAVEPOINT goal_c_rls_check;"])assert.ok(sql.includes(required),required);
  assert.equal(sql.slice(sql.indexOf('REVOKE EXECUTE')),legacy.slice(legacy.indexOf('REVOKE EXECUTE')));
  assert.doesNotMatch(sql,/\bGRANT\b|DROP FUNCTION|DROP EVENT TRIGGER/);
});
