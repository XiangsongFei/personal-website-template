import assert from 'node:assert/strict';
import {acceptancePlan,createAcceptanceMeter} from '../j3-j4/plan.mjs';
import {assertJ3Owners,runJ3Persistence} from './persistence.mjs';

const plan=acceptancePlan('J3');
const phaseLimit={
  setup:plan.windows.setupMinutes*60_000,
  business:plan.windows.businessMinutes*60_000,
  reserve:plan.windows.independentCloseMinutes*60_000,
};
const steps=['closeAuthority','drainServices','clearSessions','observeClosure'];
const proofFields=['businessAndTextClosed','validatedLatches','activeGrants','activeGenerations','sessions',
  'refreshTokens','otherConnections','openLoginRoles','textPublicCallable','rpcExecuteGrants'];
const expectedProof=[true,2,0,0,0,0,0,0,false,0];

export function verifyJ3Closure(witness){
  return !!witness&&proofFields.every((name,index)=>witness[name]===expectedProof[index]);
}

// Orchestrates one acceptance program behind a separately authorized local
// driver. The driver charges before dispatch at every transport hop.
export async function runJ3Program(driver,{monotonic=()=>performance.now(),wall=Date.now,interrupted=()=>false,record=()=>{}}={}){
  const meter=createAcceptanceMeter('J3');
  let phase='setup',origin=monotonic(),admissionDeadline=Infinity,activeStep='install-closed';
  const time=()=>assert.ok(monotonic()-origin<phaseLimit[phase]&&
    (phase==='reserve'||!interrupted()&&wall()<admissionDeadline),'J3_PROGRAM_TIME_OR_STOP');
  const charge=vector=>{time();meter.take(vector);};
  const freeze=()=>{
    if(phase==='reserve')return;
    phase='reserve';
    origin=monotonic();
    meter.freeze();
  };
  const step=async(name,callback)=>{
    activeStep=name;
    time();
    const value=await callback();
    time();
    return value;
  };
  let owners,persisted,failure;
  try{
    assert.equal(await step('install-closed',()=>driver.installClosed(charge)),true);
    owners=await step('bootstrap-owners',()=>driver.bootstrapOwners(charge));
    assertJ3Owners(owners);
    assert.equal(await step('closed-schema-cache',()=>driver.exposeAndVerifyClosed(charge,owners)),true);
    const {expiresAt,qualified}=await step('open-bounded-text',()=>driver.openText(charge,owners));
    assert.ok(qualified===true&&Number.isSafeInteger(expiresAt)&&expiresAt>wall(),'J3_PROGRAM_QUALIFICATION');
    admissionDeadline=expiresAt;
    phase='business';
    origin=monotonic();
    persisted=await step('ten-module-persistence',()=>runJ3Persistence({
      owners,transport:(...args)=>driver.textRequest(charge,...args),freeze,record,
      confirmReceipt:(...args)=>driver.confirmOriginalKey(charge,...args),
    }));
    assert.equal(await step('independent-persistence-readback',()=>driver.verifyPersisted(charge,persisted)),true);
    assert.equal(await step('concurrent-stale-and-exact-replay',()=>driver.verifyConcurrency(charge,owners,freeze,record)),true);
    assert.equal(await step('browser-private-preview-and-relogin',()=>driver.verifyBrowserAndPreview(charge,owners,freeze,record)),true);
    assert.equal(await step('revocation-and-expiry',()=>driver.verifyRevocation(charge,owners,freeze,record)),true);
  }catch(error){
    failure={step:activeStep,status:error?.status==='UNKNOWN'?'UNKNOWN':'STOP'};
  }finally{
    freeze();
  }
  const cleanup={};
  for(const method of steps){
    try {
      // The safety budget is independent of normal work, and a failed
      // cleanup step cannot suppress the subsequent cleanup steps.
      const result=await driver[method](charge);
      cleanup[method]=method==='observeClosure'?verifyJ3Closure(result):result===true;
    }catch { cleanup[method]=false; }
  }
  // OS-only process/socket teardown must run even if no metered calls remain.
  try { cleanup.stopResources=await driver.stopResources({removalAllowed:!failure&&Object.values(cleanup).every(Boolean)})===true; }
  catch { cleanup.stopResources=false; }
  return {failure,cleanup,meter:meter.snapshot(),
    success:!failure&&Object.values(cleanup).every(Boolean),persisted};
}
