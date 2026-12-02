import assert from 'node:assert/strict';
import {freeGiB} from '../j1-a/inputs.mjs';
import {applyInstallPlan,loadInstallPlan} from '../j2/install-plan.mjs';
import {nativeInstallDriver,profileLimits} from '../j2/native.mjs';

export const j4InstallSHA='232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5';
const {normal,close,seconds}=profileLimits('empty');
export const j4ClosedFoundationBudget=Object.freeze({
  normal:{sql:normal.installSql+normal.maintenanceSql+normal.observeSql,storage:normal.storageHealth},
  close:{sql:close.maintenanceSql+close.observeSql,safetyMutations:close.maintenanceSql},
  seconds,
});

// This builder performs only the empty, closed foundation. It uses no Auth
// listener, business authorization, Worker RPC, or native object request.
export function createJ4Foundation({run,config,inputs,stock,take,save,label='source',interrupted=()=>false}){
  assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_FOUNDATION_RUN');
  assert.ok(['source','restore'].includes(label),'J4_FOUNDATION_LABEL');
  const marker=label==='restore'?run+'-restore':run;
  assert.ok(!interrupted()&&freeGiB('/private/tmp')>=10,'J4_FOUNDATION_START_DISK');
  const plan=loadInstallPlan(config);
  assert.equal(plan.sha256,j4InstallSHA,'J4_FOUNDATION_PLAN_DIGEST');
  assert.equal(plan.entries.length,29,'J4_FOUNDATION_INSTALL_COUNT');
  const driver=nativeInstallDriver({run:marker,inputs,stock,save,interrupted,j4Target:label,takeJ4:take});
  let started=false;
  let closed=false;
  return {
    async install(){
      assert.ok(!started&&!closed,'J4_FOUNDATION_ALREADY_STARTED');
      started=true;
      driver.start();
      const applied=await applyInstallPlan(plan,driver,{j4Target:label});
      const witness=driver.closedFoundation();
      assert.equal(applied.database,witness.database);
      assert.equal(applied.database,'ecv_s49_r02');
      return {...witness,completed:applied.completed};
    },
    async close(remove){
      assert.ok(!closed,'J4_FOUNDATION_ALREADY_CLOSED');
      closed=true;
      return driver.close(remove);
    },
  };
}
