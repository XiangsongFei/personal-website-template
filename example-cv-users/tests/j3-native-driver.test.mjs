import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync,lstatSync} from 'node:fs';
import {test} from 'node:test';
import {verifyJ3NativeApproval,createJ3NativeDriver} from '../scripts/j3/native-driver.mjs';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {dbTarget} from '../scripts/j1-a/target.mjs';

const run='j3-'+randomUUID().replaceAll('-','').slice(0,16);
const siteKeys={alice:randomUUID(),bob:randomUUID()};
const binding={run,profile:'J3',scope:'J3-OWNER-TEXT-AND-PRIVATE-PREVIEW',
  authority:{qualification:{setupSiteKeys:siteKeys}}};
const approval={run,scope:binding.scope,siteKeys,bindingSHA:sha256(JSON.stringify(binding)),
  expiresAt:new Date(Date.now()+120_000).toISOString(),authorization:'APPROVED_TO_START_ONE_LOCAL_REAL_J3'};

test('J3 native inputs require original site keys plus same-run owner approval before local allocation',()=>{
  assert.doesNotThrow(()=>verifyJ3NativeApproval(binding,approval,siteKeys));
  const root='/private/tmp/ecv-'+run;
  assert.equal(existsSync(root),false);
  assert.throws(()=>createJ3NativeDriver({binding,approval:{...approval,authorization:'INSPECT_ONLY'},siteKeys}),
    /EXPECTED|APPROVED_TO_START/);
  assert.throws(()=>verifyJ3NativeApproval(binding,{...approval,run:'j3-'+'a'.repeat(16)},siteKeys),/J3_NATIVE_APPROVAL_RUN/);
  assert.throws(()=>verifyJ3NativeApproval(binding,approval,{...siteKeys,bob:randomUUID()}),/J3_NATIVE_SITE_KEYS/);
  assert.throws(()=>verifyJ3NativeApproval(binding,{...approval,expiresAt:new Date(Date.now()-1000).toISOString()},siteKeys),
    /JOINT_APPROVAL_WINDOW/);
  assert.equal(existsSync(root),false);
});

test('J3 allocates only its exact private target and refuses to reuse it', {skip:process.platform!=='darwin'},t=>{
  const target=dbTarget(run,{}, {sql(){}});
  t.after(()=>target.remove());
  assert.equal(target.root,'/private/tmp/ecv-'+run);
  assert.equal(target.socket,target.root+'/pgsock');
  assert.equal(target.port,55473);
  assert.equal(lstatSync(target.root).mode&0o777,0o700);
  assert.equal(lstatSync(target.socket).mode&0o777,0o700);
  const conn=new URL(target.dsn('supabase_auth_admin'));
  assert.equal(conn.searchParams.get('host'),target.socket);
  assert.throws(()=>dbTarget(run,{}, {sql(){}}),{code:'EEXIST'});
  assert.throws(()=>target.recoveryCommand('pg_dump','postgres',[]),/J2_RECOVERY_SCOPE/);
});
