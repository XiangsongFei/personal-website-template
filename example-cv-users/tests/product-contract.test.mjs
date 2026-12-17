// Shape and separation checks only. A live database must still attest all policies.
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerTextPolicies} from '../lib/site/owner-text-contract.ts';
const source=file=>readFileSync(new URL('../supabase/candidates/admin-session/'+file+'.sql',import.meta.url),'utf8');
const auth=source('authority'), text=source('text'), stop=source('stop');
test('private product RPCs match the server whitelist, and no other routine is an HTTPS operation',()=>{
  const names=[...text.matchAll(/CREATE FUNCTION cv_product_api\.(\w+)\(/g)].map(m=>m[1]);
  assert.deepEqual(names.sort(),['prepare_private_workspace',...ownerTextPolicies.map(p=>p.routine)].sort());
  assert.ok(names.every(n=>!['create_site','publish_site','apply_business_grant','identity'].includes(n)));
  assert.match(auth,/CREATE FUNCTION cv_product_api\.identity\(\)/);
});
test('product scripts are closed, preserve tested contracts and separate identities',()=>{
  assert.equal(auth.match(/CREATE ROLE ecv_product_\w+ NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS/g)?.length,3);
  for(const s of [auth,text,stop]){
    assert.doesNotMatch(s,/ALTER ROLE \w+ LOGIN|SET enabled=true|CREATE OR REPLACE FUNCTION|DROP (?:SCHEMA|FUNCTION|TABLE)|ALTER TABLE auth\./i);
    assert.doesNotMatch(s,/(?:INSERT INTO|UPDATE|DELETE FROM) (?:site_|goal_c_|auth\.)/i);
    assert.match(s,/AND ssl IS TRUE/);
  }
  assert.match(auth,/goal_c_r3_private\.live_credential\(u,first_seen\) IS DISTINCT FROM true/);
  assert.match(auth,/a\.global_epoch IS NOT DISTINCT FROM global_generation/);
  assert.match(auth,/a\.revoked_at IS NULL FOR SHARE/);
  assert.match(text,/FORCE ROW LEVEL SECURITY/);
  assert.match(text,/CREATE POLICY own/);
  assert.match(text,/a\.actor_sid=\(current_setting/);
  assert.match(stop,/pg_advisory_xact_lock\(3303,5\)/);
  assert.match(stop,/SET revoked_at=clock_timestamp\(\) WHERE revoked_at IS NULL/);
  assert.match(stop,/connections_zero/);
});
