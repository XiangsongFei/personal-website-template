import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {sha256} from '../scripts/j1-a/inputs.mjs';
import {mediaProfile} from '../scripts/j6/media-execution-binding.mjs';
import {explicitJ7Authorization,explicitJ7AuthoritySource} from '../scripts/j7/explicit-retry.mjs';

const controller=new URL('../scripts/j6/media-run.mjs',import.meta.url);
const bindingModule=new URL('./media-execution-binding.mjs',controller).href;
const entry='b'.repeat(64);
const sourceHead='a'.repeat(40);

function write(path,value){
  const bytes=JSON.stringify(value);
  writeFileSync(path,bytes,{mode:0o600});
  return sha256(bytes);
}

function runController(t,run,{rows,result,retainRestore=false}){
  const scratch=mkdtempSync(join(realpathSync(tmpdir()),'joint-media-controller-'));
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  const ledger=join(scratch,'.goal-b-local-authority');
  const directory=join(scratch,'runs',run);
  const staged=join(scratch,'staged');
  for(const folder of [ledger,directory,join(staged,'scripts/j6')])mkdirSync(folder,{recursive:true,mode:0o700});
  const profile=mediaProfile(run);
  const target={root:join(scratch,'source'),authPort:1,workerPort:2,storagePort:3};
  const restoreTarget={root:join(scratch,'restored')};
  if(retainRestore)mkdirSync(restoreTarget.root,{mode:0o700});
  const authorityPath=join(ledger,'authority.json');
  const authoritySHA=write(authorityPath,{goal:'Goal B',source:'USER_STANDING_LOCAL_PREAUTHORIZATION',
    stages:['J6-A','J6-B','J6-C','J7-LOCAL-MOCK','J2-C2'],
    execution:{target:'fresh-dedicated-local',data:'synthetic-only',externalServiceRequests:0,cloudUSD:0,
      liveStagesInParallel:0,maxAttemptsPerStage:2,approvalTTLMinutes:60},
    explicitlyApprovedFirstJ6A:{run:'j6-a-0123456789abcdef',bindingSHA:entry}});
  for(const stage of ['J6-A','J6-B','J6-C']){
    const evidence=join(ledger,stage+'-journal.json');
    const evidenceSHA=write(evidence,{fixture:stage});
    const receipt=join(ledger,stage+'-receipt.json');
    const outcome=stage.replaceAll('-','_')+'_NATIVE_PASS_CLEANED';
    const receiptSHA=write(receipt,{outcome,bindingSHA:entry,evidence,evidenceSHA});
    write(join(ledger,stage+'-01.json'),{stage,attempt:1,authoritySHA,outcome,
      run:'j6-a-0123456789abcdef',bindingSHA:entry,receipt,receiptSHA,evidenceSHA});
  }
  const retry=profile.j7?{firstRun:'j7-fedcba9876543210',firstStop:'LEGACY_STOP_REASON_UNCLASSIFIED',
    evidenceSHA:entry,authorityPath,authoritySHA}:undefined;
  const firstClaim=retry?join(ledger,'J7-LOCAL-MOCK-01.claim.json'):null;
  const firstClaimSHA=retry?write(firstClaim,{stage:profile.ledger,run:retry.firstRun,attempt:1,authoritySHA}):null;
  const binding={run,target,profile:profile.stage,scope:profile.scope,ready:retry?
    'EXPLICIT_J7_RETRY_APPROVAL_REQUIRED':'LOCAL_PREAUTHORIZATION_READY',sourceHead,pinnedRuntime:{worker:{entry}},
    inputs:{},externalRequests:0,cloudUSD:0,...(retry?{retry}:{})};
  const bindingSHA=sha256(JSON.stringify(binding));
  write(join(directory,'candidate.json'),{binding,bindingSHA,realRun:'NOT_RUN'});
  const approval={authorization:retry?explicitJ7Authorization:'APPROVED_FROM_GOAL_B_STANDING_LOCAL_AUTHORITY',
    scope:profile.scope,run,bindingSHA,sourceHead,workerSHA:entry,inputsSHA:sha256('{}'),authorityPath,authoritySHA,
    authoritySource:retry?explicitJ7AuthoritySource:'USER_STANDING_LOCAL_PREAUTHORIZATION',
    attempt:retry?2:1,expiresAt:new Date(Date.now()+60_000).toISOString(),
    ...(retry?{firstStop:retry.firstStop,firstRun:retry.firstRun,firstEvidenceSHA:retry.evidenceSHA}:{})};
  const approvalSHA=write(join(directory,'approval.json'),approval);

  // Run the production controller and approval verifier. Supply a synthetic
  // legacy witness and replace only the native entry points and scene result.
  const replacements={
    [bindingModule]:`
      import {mediaProfile as realProfile} from ${JSON.stringify(bindingModule+'?original')};
      export {mediaRun} from ${JSON.stringify(bindingModule+'?original')};
      export const mediaProfile = run => ({...realProfile(run),root:${JSON.stringify(join(scratch,'runs'))},
        restoreTarget:${JSON.stringify(restoreTarget)},checkEvidence:()=>({fixture:true})});
      export const assertMediaTargetFresh = async () => {};
      export const confirmMediaBinding = async candidate => candidate;
      export const collectMediaBinding = () => {throw new Error('unexpected candidate collection');};
    `,
    [new URL('../j7/explicit-retry.mjs',controller).href]:`
      export {explicitJ7Authorization,explicitJ7AuthoritySource} from
        ${JSON.stringify(new URL('../j7/explicit-retry.mjs?original',controller).href)};
      export const j7LegacyStopAnchor = () => (${JSON.stringify(retry??null)});
    `,
    [new URL('../j5/execution-snapshot.mjs',controller).href]:
      `export const stageJ5Execution = async () => ({staged:${JSON.stringify(staged)},close(){}});
       export const j5DependencyDigest = () => {throw new Error('unexpected build');};`,
    [new URL('../j1-a/target.mjs',controller).href]:`
      export * from ${JSON.stringify(new URL('../j1-a/target.mjs?original',controller).href)};
      export const portClosed = async () => true;
    `,
  };
  const hooks=join(scratch,'hooks.mjs');
  writeFileSync(hooks,`import {registerHooks} from 'node:module';
    const sources = ${JSON.stringify(replacements)};
    registerHooks({load(url, context, next){
      return Object.hasOwn(sources,url)?{format:'module',source:sources[url],shortCircuit:true}:next(url,context);
    }});`);
  writeFileSync(join(staged,'scripts/j6/media-staged-run.mjs'),`
    import {writeFileSync} from 'node:fs';
    import {readFileSync} from 'node:fs';
    JSON.parse(readFileSync(0,'utf8'));
    writeFileSync(${JSON.stringify(join(directory,run+'-scene.jsonl'))}, ${JSON.stringify(rows.map(([kind,data],index)=>
      JSON.stringify({run,sequence:index+1,kind,data})).join('\n')+'\n')});
    process.exitCode=${result};
  `);
  const child=spawnSync(process.execPath,['--import',hooks,fileURLToPath(controller),'--execute',run,approvalSHA],
    {encoding:'utf8',timeout:10_000});
  const prefix=profile.ledger+'-0'+approval.attempt;
  assert.equal(child.status,result,child.error?.message??child.stderr);
  assert.equal(child.stderr,'');
  const claim=JSON.parse(readFileSync(join(ledger,prefix+'.claim.json')));
  const terminal=JSON.parse(readFileSync(join(ledger,prefix+'.json')));
  assert.equal(claim.run,run);
  assert.equal(claim.attempt,approval.attempt);
  assert.equal(claim.authorizationSource,approval.authoritySource);
  assert.equal(terminal.receiptSHA,sha256(readFileSync(terminal.receipt)));
  assert.equal(terminal.evidenceSHA,sha256(readFileSync(terminal.evidence)));
  if(firstClaim)assert.equal(sha256(readFileSync(firstClaim)),firstClaimSHA);
  return {terminal,active:existsSync(join(ledger,'formal-active.json'))};
}

test('J7 explicit retry records successful claim and receipt in attempt 02 only',t=>{
  const run='j7-0123456789abcdef';
  const {terminal,active}=runController(t,run,{rows:[['retirement',{verified:true}]],result:0});
  assert.equal(terminal.outcome,'J7_LOCAL_MOCK_NATIVE_PASS_CLEANED');
  assert.equal(active,false);
});

test('J2-C2 retains the active record when only the source is independently retired',t=>{
  const {terminal,active}=runController(t,'j2-c2-0123456789abcdef',
    {rows:[['retirement',{verified:true}]],result:1,retainRestore:true});
  assert.equal(terminal.outcome,'STOPPED_CLEANUP_UNVERIFIED');
  assert.deepEqual([terminal.closed,terminal.removed,active],[false,false,true]);
});

test('J2-C2 distinguishes two verified retirements from two removed targets',t=>{
  const {terminal,active}=runController(t,'j2-c2-0123456789abcdef',
    {rows:[['restore-retirement',{verified:true}],['retirement',{verified:true}]],result:1,retainRestore:true});
  assert.equal(terminal.outcome,'STOPPED_WITH_CLOSED_PRIVATE_EVIDENCE');
  assert.deepEqual([terminal.closed,terminal.removed,active],[true,false,false]);
});

test('J2-C2 records a clean stop only when both targets are verified and removed',t=>{
  const {terminal,active}=runController(t,'j2-c2-0123456789abcdef',
    {rows:[['restore-retirement',{verified:true}],['retirement',{verified:true}]],result:1});
  assert.equal(terminal.outcome,'STOPPED_AND_CLEANED');
  assert.deepEqual([terminal.closed,terminal.removed,active],[true,true,false]);
});
