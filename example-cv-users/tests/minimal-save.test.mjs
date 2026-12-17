import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {renderManagedProduct} from '../scripts/s36-hosted/render-managed-product.mjs';
import {renderMinimalSave} from '../scripts/s36-hosted/render-minimal-save.mjs';

const options={projectRef:'makwjnbubmrmopjhzror',serverVersionNum:170012};
const {install,activate,stop,retire,sha256}=renderMinimalSave(options);
const base=renderManagedProduct(options);
const auth=install.get('authority.sql'),text=install.get('text.sql'),gate=install.get('managed.sql');
const digest=sql=>createHash('sha256').update(sql).digest('hex');
const fragments=(sql,tag)=>sql.split('$'+tag+'$').filter((_,i)=>i%2);

test('assembly is deterministic and limited to the existing Users project and exact PG version',()=>{
  assert.deepEqual(sha256,renderMinimalSave(options).sha256);
  for(const patch of [{projectRef:'other'},{serverVersionNum:170011}])
    assert.throws(()=>renderMinimalSave({...options,...patch}),/Unexpected admin database/);
  assert.deepEqual([...install.keys()],['authority.sql','text.sql','managed.sql']);
  for(const [name,sql] of [...install,['activate.sql',activate],['stop.sql',stop],['retire.sql',retire]]){
    assert.equal(digest(sql),sha256[name]);
    assert.ok(sql.includes(options.projectRef)&&sql.includes('170012')&&sql.includes('ssl IS TRUE'));
    assert.doesNotMatch(sql,/\b(?:site_private|site_data|goal_c_r3_api|goal_c_r3_private|site_credential)\.|\bpublic\.rls_auto_enable|ALTER TABLE auth\.|DROP (?:TABLE|SCHEMA|TRIGGER)|UPDATE auth\.|\bSET enabled=true|INSERT INTO cv_product_gate.signing_key/i);
  }
});
test('fresh business namespace only, no shared-role changes, no trigger attached by closed install',()=>{
  const all=[...install.values()].join('\n');
  assert.equal(all.match(/^CREATE TABLE /gm).length,10);
  // #209 applies the identical RLS statement to all four text tables in a loop.
  const [loop]=fragments(text,'rls');
  const names=loop.match(/FOREACH tab IN ARRAY ARRAY\[([^\]]+)\]/)[1].split(',').map(v=>v.slice(1,-1));
  assert.deepEqual(names,['workspaces','revisions','receipts','record_owners']);
  const ddl=all.replace(loop,()=>names.map(n=>loop.replaceAll('%I',n)).join('\n'));
  const forced=[...ddl.matchAll(/ALTER TABLE (cv_product_\w+\.\w+) FORCE ROW LEVEL SECURITY/g)].map(m=>m[1]);
  assert.equal(new Set(forced).size,10);
  assert.deepEqual(forced.sort(),[...all.matchAll(/^CREATE TABLE (cv_product_\w+\.\w+)/gm)].map(m=>m[1]).sort());
  assert.equal(all.match(/^CREATE ROLE .* NOLOGIN /gm).length,4);
  assert.doesNotMatch(all,/ ON auth\.users\b|ALTER ROLE authenticator|GRANT [^;]*ON auth\./i);
  assert.match(auth,/FROM pg_namespace WHERE nspname IN \('site_private'/);
  assert.match(auth,/USAGE WITH GRANT OPTION/);
  assert.match(auth,/has_table_privilege\('postgres','auth.users','TRIGGER'\)/);
});
test('nine RPCs, private revisions, receipt ownership and signed dispatch use the exact #209 function bodies',()=>{
  const original=base.install.get('text.sql');
  assert.equal(text.match(/^CREATE FUNCTION cv_product_api\./gm).length,9);
  assert.equal(text.slice(text.indexOf('CREATE TABLE'),text.indexOf('DO $closed$')),
    original.slice(original.indexOf('CREATE TABLE'),original.indexOf('DO $closed$')));
  for(const tag of ['dispatch','entry'])assert.deepEqual(fragments(gate,tag),fragments(base.install.get('managed.sql'),tag));
  assert.ok(gate.includes(digest(fragments(auth,'actor')[0])));
  assert.doesNotMatch(gate,/cv_product_api.identity/);
});
test('revoked, stale, suspended and pre-activation sessions remain denied',()=>{
  const [actor]=fragments(auth,'actor');
  for(const condition of ["session_user<>'authenticator'","IS DISTINCT FROM 'authenticated'",
      "a.id=s AND a.user_id=u","a.created_at>r.enabled_since","b.email_confirmed_at IS NOT NULL",
      "valid_until<=extract(epoch FROM clock_timestamp())","a.revoked_at IS NULL",
      "a.epoch=current_epoch","a.global_epoch IS NOT DISTINCT FROM global_generation",
      "a.not_after>checked","a.security_hold","NOT security_hold","'otp','recovery'",
      "cv_product_private.live_credential(u,first_seen) IS DISTINCT FROM true"])
    assert.ok(actor.includes(condition),condition);
  assert.match(auth,/OLD.security_hold<>NEW.security_hold/);
  assert.match(auth,/NEW.invalid_before:=clock_timestamp/);
});
test('watermark is transaction-bound to the actual password change and records no password material',()=>{
  const [mark]=fragments(auth,'mark'),[guard]=fragments(auth,'credential');
  assert.ok(guard.includes(digest(mark))&&activate.includes(digest(mark)));
  assert.match(mark,/pg_advisory_xact_lock\(3303,5\)/);
  assert.match(mark,/greatest\(/);
  assert.doesNotMatch(mark,/encrypted_password|EXCEPTION WHEN/i);
  assert.match(guard,/\$2>r.activated_at/);
  assert.match(guard,/\$2<=w.changed_at/);
  assert.match(guard,/pg_get_triggerdef\(t.oid\)=r.trigger_definition/);
  assert.match(activate,/OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password/);
  assert.match(auth,/SELECT,INSERT,UPDATE\(changed_at\)/);
});
test('stop closes the managed surface before separate, latched Auth retirement',()=>{
  assert.match(stop,/UPDATE cv_product_private.sessions SET revoked_at=clock_timestamp/);
  assert.match(stop,/REVOKE EXECUTE ON FUNCTION public.ecv_account_text_v1/);
  assert.match(stop,/DELETE FROM cv_product_gate.signing_key/);
  assert.doesNotMatch((stop+retire).replace(/^--.*$/gm,''),/ALTER ROLE authenticator|DELETE FROM cv_product_private\.|TRUNCATE|DROP TRIGGER|CASCADE/i);
  assert.match(retire,/r.trigger_definition/);
  assert.match(retire,/revoked_at IS NULL/);
  assert.match(retire,/WHEN \(false\) EXECUTE FUNCTION cv_product_private.record_credential_change/);
  assert.match(auth,/IF OLD.retired_at IS NOT NULL/);
  assert.match(auth,/OLD.activated_at,OLD.trigger_definition/);
  assert.match(auth,/NOT enabled OR \(activated_at IS NOT NULL AND retired_at IS NULL/);
});
