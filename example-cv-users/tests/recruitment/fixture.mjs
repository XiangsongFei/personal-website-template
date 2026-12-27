import { stack } from './stack.mjs';
import { enrolled, envelope } from './native.mjs';
import {
  install,
  revocationEvents,
} from '../../scripts/recruitment/install.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
export const facts = {
  skills: ['react', 'sql'],
  cities: ['shanghai'],
  roles: ['frontend'],
  years: 4,
  type: ['full'],
};
export const baseMigration =
  "SET ecv.recruit_install='v70-closed-v1';\n" + install();
export const reviewedEvents =
  "SET ecv.recruit_revocation='reviewed-v1';\n" + revocationEvents();
export const migration = baseMigration + reviewedEvents;
export async function prerequisite(sql) {
  // The S5 suspension table and policy, exactly the subset used by this extension.
  const src = readFileSync(
    'supabase/candidates/s5-general/01-workspaces.sql',
    'utf8',
  );
  const ddl = src.slice(
    src.indexOf('CREATE TABLE cv_product_private.s5_suspended('),
    src.indexOf('CREATE TABLE cv_product_private.s5_domains('),
  );
  assert.ok(ddl.includes('owner_id uuid PRIMARY KEY'));
  await sql(
    ddl +
      'ALTER TABLE cv_product_private.s5_suspended ENABLE ROW LEVEL SECURITY; ALTER TABLE cv_product_private.s5_suspended FORCE ROW LEVEL SECURITY;',
  );
}
export async function fixture(t) {
  const service = await stack(t, {
    beforeRest: async ({ sql }) => {
      await prerequisite(sql);
      await sql(migration);
    },
  });
  const { sql } = service;
  const people = {};
  async function account(tag) {
    people[tag] ??= await enrolled(service, tag);
    return people[tag];
  }
  async function post(tag, payload, expected = 200) {
    const person = await account(tag);
    const proof = await envelope(service, person, 'recruitment_v1', payload);
    const r = await service.wire(
      '/rpc/ecv_recruitment_v1',
      'POST',
      proof,
      person.token,
    );
    assert.equal(
      r.status,
      expected,
      payload.op + ' -> ' + r.status + ' ' + (r.body?.code ?? ''),
    );
    return r.body;
  }
  const change = (tag, op, args = {}, status = 200) =>
    post(tag, { op, request: crypto.randomUUID(), ...args }, status);
  const open = () =>
    sql('UPDATE cv_recruit.rollout SET enabled=true,everyone=true');
  return { ...service, account, post, change, open };
}
