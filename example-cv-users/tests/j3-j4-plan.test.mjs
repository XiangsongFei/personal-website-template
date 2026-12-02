import assert from 'node:assert/strict';
import {test} from 'node:test';
import {acceptancePlan,counters,createAcceptanceMeter,j3BrowserLimits} from '../scripts/j3-j4/plan.mjs';

for(const id of ['J3','J4']){
  test(id+' budgets count every downstream hop and isolate cleanup',()=>{
    const plan=acceptancePlan(id);
    const meter=createAcceptanceMeter(id);
    assert.throws(()=>meter.take({safetyMutations:1}),/JOINT_ACCEPTANCE_COUNTER/);
    for(const phase of ['normal','reserve']){
      if(phase==='reserve')meter.freeze();
      for(const {cost} of plan[phase])
        meter.take(Object.fromEntries(counters.filter(key=>cost[key]!==0).map(key=>[key,cost[key]])));
      const expected=phase==='normal'?plan.business:plan.safety;
      assert.deepEqual(meter.snapshot()[phase],expected);
      assert.throws(()=>meter.take({worker:1}),/JOINT_ACCEPTANCE_COUNTER/);
    }
    assert.throws(()=>meter.take({nativeWrites:1}),/JOINT_ACCEPTANCE_COUNTER/);
    assert.throws(()=>meter.take({storage:-1}),/JOINT_ACCEPTANCE_COUNTER/);
    assert.equal(plan.caps.protectedHttp,plan.business.protectedHttp+plan.safety.protectedHttp);
    assert.equal(plan.cloudUSD,0);
    assert.ok(plan.windows.businessMinutes<20);
    assert.ok(plan.safety.safetyMutations>0);
  });
}
test('text preview includes both collection rounds and all underlying RPCs',()=>{
  const plan=acceptancePlan('J3');
  const preview=plan.normal.find(group=>group.id==='preview-session');
  const persisted=plan.normal.find(group=>group.id==='ten-modules');
  assert.equal(persisted.calls.textSave,23);
  const roundTrips=persisted.calls.savedPreview+preview.calls.savedPreview;
  assert.equal(persisted.calls.savedPreview,2);
  assert.equal(preview.calls.savedPreview,2*j3BrowserLimits.preview);
  assert.equal(preview.calls.previewQualification,2*j3BrowserLimits['preview-head']);
  assert.ok(preview.cost.rpc+persisted.cost.rpc >= roundTrips*2*(2+1+9));
  assert.equal(preview.additional.worker,2*j3BrowserLimits.asset);
  assert.equal(plan.caps.logins,4);
  assert.equal(plan.caps.grants,4);
  const browserSave=plan.normal.find(group=>group.id==='browser-save');
  assert.equal(browserSave.cost.workerWrites,3);
  assert.equal(browserSave.cost.nativeWrites,3);
  assert.equal(browserSave.cost.keyReads,2);
  assert.ok(plan.safety.keyReads>=browserSave.cost.workerWrites);
  assert.equal(plan.caps.storage,0);
  assert.equal(plan.caps.backups,0);
});
test('file recovery may dispatch once per archive operation and uses a separate generation',()=>{
  const plan=acceptancePlan('J4');
  assert.equal(plan.caps.backups,1);
  assert.equal(plan.caps.restores,1);
  assert.equal(plan.caps.generations,2);
  assert.equal(plan.safety.nativeCreates,0);
  assert.equal(plan.safety.nativeWrites,0);
});


test('closed source can admit its single backup without reopening writes or spending the reserve',()=>{
  const text=createAcceptanceMeter('J3'),files=createAcceptanceMeter('J4');
  assert.throws(files.takeClosedBackup,/JOINT_ACCEPTANCE_BACKUP_PHASE/);
  files.freeze();
  text.freeze();
  assert.throws(text.takeClosedBackup,/JOINT_ACCEPTANCE_BACKUP_PHASE/);
  files.takeClosedBackup();
  assert.throws(files.takeClosedBackup,/JOINT_ACCEPTANCE_COUNTER backups/);
  assert.throws(()=>files.take({workerWrites:1}),/JOINT_ACCEPTANCE_COUNTER workerWrites/);
  assert.deepEqual([files.snapshot().phase,files.snapshot().normal.backups,files.snapshot().reserve.backups],['reserve',1,0]);
});

test('restore admits only its own budget after a closed source backup',()=>{
  const meter=createAcceptanceMeter('J4');
  assert.throws(meter.startRestore,/JOINT_ACCEPTANCE_RESTORE_PHASE/);
  meter.freeze();
  assert.throws(meter.startRestore,/JOINT_ACCEPTANCE_RESTORE_PHASE/);
  meter.takeClosedBackup();
  const restore=meter.startRestore();
  assert.throws(meter.startRestore,/JOINT_ACCEPTANCE_RESTORE_PHASE/);
  assert.throws(()=>restore.take({nativeCreates:1}),/JOINT_RESTORE_COUNTER nativeCreates/);
  assert.throws(()=>restore.take({backups:1}),/JOINT_RESTORE_COUNTER backups/);
  restore.take({restores:1,logins:2,grants:2,generations:1});
  assert.throws(()=>restore.take({restores:1}),/JOINT_RESTORE_COUNTER restores/);
  restore.freeze();
  restore.take({sql:1,safetyMutations:1});
  assert.throws(()=>restore.take({logins:1}),/JOINT_RESTORE_COUNTER logins/);
  assert.equal(meter.snapshot().phase,'reserve');
  assert.equal(meter.snapshot().normal.restores,1);
  assert.equal(meter.snapshot().reserve.safetyMutations,1);
});
