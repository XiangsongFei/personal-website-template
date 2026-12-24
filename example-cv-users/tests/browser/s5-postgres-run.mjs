import test from 'node:test';
import {origin} from './s5-context.mjs';
import {persistentApp} from '../fixtures/s5-pg/app.mjs';
import {runPersistentBrowser} from './s5-postgres.mjs';

test('S5 Chrome and the compiled Worker retain two real PostgreSQL sites across restarts',{timeout:180000},
  async t=>runPersistentBrowser(t,await persistentApp(t,{origin})));
