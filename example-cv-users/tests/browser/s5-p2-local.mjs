import test from 'node:test';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {origin} from './s5-context.mjs';
import {runP2Core,runP2Extra} from './s5-p2.mjs';
test('P2 browser rehearsal on socket PG, synthetic identity and HTTP adapter',{timeout:360000},async t=>{
  const app=await managedApp(t,{origin});
  const accounts=['a','b'].map(name=>({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD}));
  await t.test('original lifecycle and duplicate acknowledgement',async t=>runP2Core(t,app,accounts));
  await t.test('full text and timed consistency',async t=>runP2Extra(t,app,accounts));
});
