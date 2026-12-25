import test from 'node:test';
import {origin} from './s5-context.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {runManagedUX} from './s5-managed-ux.mjs';

test('Managed bilingual UX and sign-in after republication at four widths',{timeout:240000},
  async t=>runManagedUX(t,await managedApp(t,{origin})));
