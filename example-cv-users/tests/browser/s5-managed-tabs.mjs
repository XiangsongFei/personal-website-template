import test from 'node:test';
import {origin} from './s5-context.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {runPersistentConflicts} from './s5-postgres.mjs';

test('Managed Chrome PostgreSQL stale tabs, independent email consent and account switch',{timeout:90000},
  async t=>runPersistentConflicts(t,await managedApp(t,{origin})));
