import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {portClosed} from '../scripts/j1-a/target.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {acceptancePlan,createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {createJ4SourceFoundation,j4ClosedFoundationBudget} from '../scripts/j4/source-foundation.mjs';

const configPath=process.env.J3_TEST_PG_TOOLS;
const requested=process.env.J4_TEST_CLOSED_FOUNDATION==='1';

test('J4 meters the closed foundation separately from business and teardown',()=>{
  const plan=acceptancePlan('J4');
  const install=plan.normal.find(group=>group.id==='closed-source-install');
  const stop=plan.reserve.find(group=>group.id==='closed-source-install-stop');
  assert.deepEqual(install.additional,j4ClosedFoundationBudget.normal);
  assert.deepEqual(stop.additional,j4ClosedFoundationBudget.close);
  assert.equal(install.cost.protectedHttp,install.additional.storage);
  assert.ok(Object.keys(install.calls).length===0&&stop.cost.protectedHttp===0);
  assert.equal(install.cost.nativeWrites,0);
  assert.equal(install.cost.nativeCreates,0);
});

test('J4 source installs frozen foundation and shuts down native services with every business gate closed',
  {skip:!requested||process.platform!=='darwin',timeout:150000},async testCase=>{
    assert.ok(configPath,'J4_FOUNDATION_TEST_INPUTS');
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const run='j4-'+randomBytes(8).toString('hex');
    const root='/private/tmp/ecv-'+run;
    const meter=createAcceptanceMeter('J4');
    const inputs={binding:{tools:nativeBinaries(config.tools)}};
    const stock=stockStorageInputs(config.storageSource);
    let receipt={},completed;
    const driver=createJ4SourceFoundation({run,config,inputs,stock,take:meter.take,
      save:change=>{receipt={...receipt,...change};}});
    try{
      completed=await driver.install();
      assert.equal(completed.target.root,root);
      assert.equal(completed.target.socket,join(root,'pgsock'));
      assert.equal(completed.target.port,55474);
      assert.equal(completed.database,'ecv_s49_r02');
      assert.equal(completed.completed.length,33);
      assert.deepEqual(completed.completed,receipt.applied);
      for(const checkpoint of ['auth-bootstrap','local-auth-bridge','stock-storage-schema','closed-catalog'])
        assert.ok(completed.completed.includes(checkpoint),checkpoint);
      assert.equal(receipt.installInFlight,null);
      assert.equal(receipt.renameInFlight,null);
      assert.equal(completed.identity,receipt.targetIdentity);
      assert.ok(Object.values(completed.catalog).every(Boolean));
      assert.ok(Object.values(completed.closed).every(Boolean));
      assert.match(receipt.closedAuthBridge,/^[a-f0-9]{64}$/);
      assert.equal(receipt.counts.normal.installSql,29);
      assert.ok(await portClosed(19443),'J4_SOURCE_FOUNDATION_STORAGE_EXIT');
      await assert.rejects(driver.install(),/J4_FOUNDATION_ALREADY_STARTED/);
    }finally{
      meter.freeze();
      const stopped=await driver.close(Boolean(completed));
      assert.deepEqual(stopped.failures,[]);
      assert.equal(stopped.verified,true);
      const {normal,reserve}=meter.snapshot();
      testCase.diagnostic(JSON.stringify({run,sourceClosed:Boolean(completed),catalog:receipt.closedCatalog,
        bridgeSHA:receipt.closedAuthBridge,installation:stopped.counts,
        usage:{normal:{sql:normal.sql,storage:normal.storage,grants:normal.grants,nativeCreates:normal.nativeCreates},
          reserve:{sql:reserve.sql,mutations:reserve.safetyMutations}},stopped:stopped.verified}));
    }
    assert.equal(existsSync(root),false);
    assert.ok(await portClosed(19443));
  });
