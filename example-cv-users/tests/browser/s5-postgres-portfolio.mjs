import test from 'node:test';
import {origin} from './s5-context.mjs';
import {persistentApp} from '../fixtures/s5-pg/app.mjs';
import {runPortfolio} from './s5-postgres.mjs';

test('S5 PostgreSQL bilingual portfolio, responsive typography and keyboard anchors',{timeout:90000},
  async t=>runPortfolio(t,await persistentApp(t,{origin})));
