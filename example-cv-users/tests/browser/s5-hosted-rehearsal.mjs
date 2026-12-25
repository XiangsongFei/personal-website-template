import test from 'node:test';
import {TEST_PASSWORD} from '../auth-fixture.mjs';
import {managedApp} from '../fixtures/s5-managed/app.mjs';
import {origin} from './s5-context.mjs';
import {runHostedBrowser} from './s5-hosted.mjs';

test('Two-user Chrome rehearsal with local Auth and transport, real PG and compiled Worker',{timeout:300000},async t=>{
  const app=await managedApp(t,{origin});
  await runHostedBrowser(t,app,{
    accounts:['a','b'].map(name=>({email:'user-'+name+'@example.invalid',password:TEST_PASSWORD})),
    slugs:['field-guide','tidal-mapping']
  });
});
