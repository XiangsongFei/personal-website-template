import test from 'node:test';
import {origin} from './s5-context.mjs';
import {persistentApp} from '../fixtures/s5-pg/app.mjs';
import {runPersistentConflicts} from './s5-postgres.mjs';

test('S5 Chrome PostgreSQL stale tabs, independent email consent and account switch',{timeout:90000},
  async t=>runPersistentConflicts(t,await persistentApp(t,{origin})));
