import test from 'node:test';
import {origin} from './s5-context.mjs';
import {persistentApp} from '../fixtures/s5-pg/app.mjs';
import {runPersistentBrowser,runPersistentConflicts,runPortfolio} from './s5-postgres.mjs';

test('S5 Chrome and the compiled Worker retain two real PostgreSQL sites across restarts',{timeout:180000},
  async t=>runPersistentBrowser(t,await persistentApp(t,{origin})));

test('S5 Chrome PostgreSQL stale tabs, independent email consent and account switch',{timeout:90000},
  async t=>runPersistentConflicts(t,await persistentApp(t,{origin})));

test('S5 PostgreSQL bilingual portfolio, responsive typography and keyboard anchors',{timeout:90000},
  async t=>runPortfolio(t,await persistentApp(t,{origin})));
