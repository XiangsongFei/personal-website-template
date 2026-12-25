import test from 'node:test';
import {origin} from './s5-context.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {runPersistentBrowser} from './s5-postgres.mjs';

test('Managed Chrome and the compiled Worker retain two real PostgreSQL sites across restarts',{timeout:180000},
  async t=>runPersistentBrowser(t,await managedApp(t,{origin})));
