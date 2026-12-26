import { fixture, spec } from '../s11/fixture.mjs';
import { install, rpc } from '../../scripts/s12/store.mjs';
import { randomUUID } from 'node:crypto';
export async function taskFixture(t) {
  const base = await fixture(t, true);
  const { db, actors, save, org } = base;
  await install(db);
  const job = await save({
    spec: { ...spec, skills: ['react', 'sql'], skillMode: 'any' },
  });
  const act = (tag, op, args = {}) =>
    rpc(db, actors[tag], { op, org, request: randomUUID(), ...args });
  const create = (options = {}) =>
    act('B', 'create', {
      goal: 'Sample role',
      job: job.id,
      jobRevision: 1,
      jd: 'Review job skills',
      ...options,
    });
  return { ...base, act, createTask: create, job };
}
