import test from 'node:test';
import {origin} from './s5-context.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {runPortfolio} from './s5-postgres.mjs';

test('Managed PostgreSQL bilingual portfolio, responsive typography and keyboard anchors',{timeout:90000},
  async t=>runPortfolio(t,await managedApp(t,{origin})));
