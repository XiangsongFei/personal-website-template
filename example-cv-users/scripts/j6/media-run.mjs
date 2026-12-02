import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {closeSync,existsSync,mkdirSync,mkdtempSync,openSync,realpathSync,unlinkSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {buildFromCommit} from '../j3-j4/artifact.mjs';
import {verifySafariDownloadDirectory} from '../j4/safari-download.mjs';
import {runJ4RestoredBrowserFixture} from '../../tests/browser/j4-restored-files.mjs';
import {stageJ5Execution} from '../j5/execution-snapshot.mjs';
import {createReceipt,privateJson} from '../shared/joint-local-candidate.mjs';
import {assertMediaTargetFresh,collectMediaBinding,confirmMediaBinding,mediaProfile,mediaRun} from './media-execution-binding.mjs';
import {durableMediaJson,makeMediaApproval,verifyMediaApproval} from './media-preauthorization.mjs';
import {readJ6BEvidence} from './media-scene-evidence.mjs';

async function executeStaged({directory,binding,snapshot,signal,run,mode,approvalSHA}){
  signal.throwIfAborted();
  const log=openSync(join(directory,'native-execution.log'),'wx',0o600);
  let cancel;
  try{
    const child=spawn(process.execPath,['scripts/j6/media-staged-run.mjs'],{cwd:snapshot.staged,
      env:{...safeEnv,PATH:dirname(process.execPath)+':/usr/bin:/bin'},stdio:['pipe',log,log]});
    let failure;
    child.once('error',error=>{failure=error;});
    const closed=new Promise(resolve=>child.once('close',(...result)=>resolve(result)));
    cancel=()=>child.kill('SIGTERM');
    signal.addEventListener('abort',cancel,{once:true});
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify({run,directory,mode,build:buildWitness(binding),expectedStock:binding.stock,safariDownloadDirectory:binding.safariDownloadDirectory,
      expectedRecoveryTools:binding.recoveryTools,approvalSHA}));
    const status=await closed;
    if(failure)throw failure;
    assert.deepEqual(status,[0,null],'J6_B_EXECUTION_STAGED_STOP');
  }finally{
    if(cancel)signal.removeEventListener('abort',cancel);
    closeSync(log);
  }
}

const buildWitness=binding=>({sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker});
const journalPath=(directory,run)=>join(directory,run+'-scene.jsonl');
const readCandidate=root=>privateJson(join(root,'candidate.json'),root);

async function safariSystemPreflight(directory,binding,signal){
  if(!binding.safariDownloadDirectory)return;
  verifySafariDownloadDirectory(binding.safariDownloadDirectory);
  signal.throwIfAborted();
  const out=mkdtempSync(join(directory,'safari-system-preflight.'));
  const result=await runJ4RestoredBrowserFixture({kind:'safari',mode:'safari-system',
    artifact:binding.workerDirectory,playwright:binding.browser.playwright.path,out,
    safariDownloadDirectory:binding.safariDownloadDirectory,downloadScope:'J6-C'});
  assert.ok(result.passed&&result.closed,'J6_C_SAFARI_SYSTEM_PREFLIGHT');
  verifySafariDownloadDirectory(binding.safariDownloadDirectory);
  signal.throwIfAborted();
  const receipt=join(out,'safari-receipt.json');
  return {receipt,sha256:sha256(checkedFile(receipt))};
}

async function main([mode,run,...args],signal){
  assert.ok(['--build','--rehearse','--bind','--bind-retry','--recheck','--authorize','--execute'].includes(mode),'J6_B_EXECUTION_USAGE');
  assert.match(run,mediaRun);
  const profile=mediaProfile(run);
  const {root:mediaRoot,stage,ledger:ledgerStage,pass}=profile;
  const root=join(mediaRoot,run),buildDirectory=join(mediaRoot,run+'-bound-build');
  const buildRecord=join(buildDirectory,'binding.json'),approvalFile=join(root,'approval.json');
  const formalReceipt=join(root,run+'.json');
  if(mode==='--build'){
    assert.equal(args.length,0);
    assert.ok(!existsSync(root),'J6_B_CANDIDATE_EXISTS');
    const build=buildFromCommit(run);
    durableMediaJson(buildRecord,build);
    console.log(JSON.stringify(build));
    return;
  }
  if(['--rehearse','--bind','--bind-retry'].includes(mode)){
    assert.equal(args.length,mode==='--bind-retry'?9:mode==='--bind'?6:2);
    assert.ok(mode!=='--bind-retry'||profile.j7,'J7_RETRY_BIND_SCOPE');
    assert.ok(!existsSync(root),'J6_B_CANDIDATE_EXISTS');
    const built=privateJson(buildRecord,buildDirectory);
    assert.equal(built.directory,join(buildDirectory,'dist'));
    assert.equal(built.log,join(buildDirectory,'build.log'));
    checkedFile(built.log,built.logSHA256);
    const [priorConfig,candidateBase]=args.slice(0,2).map(path=>realpathSync(path));
    const options={run,priorConfig,candidateBase,workerDirectory:built.directory};
    const retry=mode==='--bind-retry'?{firstRun:args[6],authorityPath:realpathSync(args[7]),authoritySHA:args[8]}:undefined;
    const binding=mode!=='--rehearse'?await confirmMediaBinding({...options,developmentRun:args[2],retry,
      developmentEvidence:realpathSync(args[3]),reviewPath:realpathSync(args[4]),reviewLog:realpathSync(args[5])}):
      await collectMediaBinding(options);
    assert.equal(binding.sourceHead,built.sourceHead);
    assert.equal(binding.sourceTree,built.sourceTree);
    if(mode!=='--rehearse'){
      mkdirSync(root,{mode:0o700});
      const bindingSHA=sha256(JSON.stringify(binding));
      durableMediaJson(join(root,'candidate.json'),{binding,bindingSHA,realRun:'NOT_RUN'});
      console.log(JSON.stringify({run,bindingSHA,sourceHead:binding.sourceHead,workerSHA:binding.pinnedRuntime.worker.entry,
        inputsSHA:sha256(JSON.stringify(binding.inputs)),ready:binding.ready,...(binding.retry?{previous:binding.retry}:{})}));
      return;
    }
    const developmentRun=stage.toLowerCase()+'-'+randomBytes(8).toString('hex');
    assert.notEqual(developmentRun,run);
    await assertMediaTargetFresh(developmentRun);
    const directory=mkdtempSync(join(mediaRoot,run+'.development.'));
    const safariPreflight=await safariSystemPreflight(directory,binding,signal);
    const snapshot=await stageJ5Execution(directory,binding,{signal});
    try{
      await executeStaged({directory,binding,snapshot,signal,run:developmentRun,mode:'DEVELOPMENT'});
      const evidence=journalPath(directory,developmentRun);
      const result=profile.checkEvidence(readJ6BEvidence(evidence,developmentRun),buildWitness(binding),'DEVELOPMENT',profile.budgets);
      console.log(JSON.stringify({developmentRun,evidence,safariPreflight,result}));
    }finally{snapshot.close();}
    return;
  }

  const candidate=readCandidate(root),{binding,bindingSHA}=candidate;
  assert.equal(binding.run,run);
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J6_B_CANDIDATE_DIGEST');
  assert.ok(!existsSync(formalReceipt),'J6_B_ALREADY_STARTED');
  assert.deepEqual(await confirmMediaBinding(binding),binding,'J6_B_CANDIDATE_DRIFT');
  if(mode==='--authorize'){
    assert.equal(args.length,2);
    const approval=makeMediaApproval(candidate,realpathSync(args[0]),args[1]);
    const ledger=verifyMediaApproval(candidate,approval);
    assert.ok(!existsSync(join(ledger,ledgerStage+'-01.claim.json'))&&!existsSync(join(ledger,'formal-active.json')),'J6_B_LEDGER_BUSY');
    console.log(durableMediaJson(approvalFile,approval));
    return;
  }
  let approval,ledger,ledgerName;
  if(mode==='--execute'){
    assert.ok(args.length===1&&/^[a-f0-9]{64}$/.test(args[0]),'J6_B_APPROVAL_REQUIRED');
    approval=privateJson(approvalFile,root,args[0]);
    ledger=verifyMediaApproval(candidate,approval);
    ledgerName=ledgerStage+'-0'+approval.attempt;
  }else assert.equal(args.length,0);
  const snapshot=await stageJ5Execution(root,binding,{signal});
  const evidence=journalPath(root,run);
  let persist,active,terminalRecorded=false;
  try{
    signal.throwIfAborted();
    if(mode==='--recheck'){console.log('J6_B_CLOSED_BINDINGS_CONFIRMED');return;}
    await assertMediaTargetFresh(run);
    signal.throwIfAborted();
    verifyMediaApproval(candidate,approval);
    assert.ok(!existsSync(join(ledger,ledgerName+'.claim.json')),'J7_RETRY_ALREADY_CONSUMED');
    const opening=join(ledger,'formal-active.json');
    const claim={stage:ledgerStage,attempt:approval.attempt,run,bindingSHA,approvalSHA:args[0],authoritySHA:approval.authoritySHA,
      authorizationSource:approval.authoritySource,controllerPid:process.pid,startedAt:new Date().toISOString()};
    durableMediaJson(opening,claim);
    active=opening;
    durableMediaJson(join(ledger,ledgerName+'.claim.json'),claim);
    persist=createReceipt(root,approval,args[0]);
    if(binding.safariPreflight)persist({safariPreflight:binding.safariPreflight});
    await executeStaged({directory:root,binding,snapshot,signal,run,mode:'FORMAL',approvalSHA:args[0]});
    const result=profile.checkEvidence(readJ6BEvidence(evidence,run),buildWitness(binding),'FORMAL',profile.budgets);
    signal.throwIfAborted();
    snapshot.close();
    const outcome={outcome:pass,endedAt:new Date().toISOString(),evidence,
      evidenceSHA:sha256(checkedFile(evidence)),...result};
    persist(outcome);
    terminalRecorded=true;
    durableMediaJson(join(ledger,ledgerName+'.json'),{...claim,...outcome,receipt:formalReceipt,receiptSHA:sha256(checkedFile(formalReceipt))});
    unlinkSync(active);
    console.log(outcome.outcome);
  }catch(error){
    if(terminalRecorded)throw error;
    if(!persist){if(active)unlinkSync(active);throw error;}
    let unknown=true,closed=false,evidenceSHA,reason;
    try{
      const lines=readJ6BEvidence(evidence,run);
      unknown=profile.pendingWrites(lines).length!==0;
      const retirement=lines.findLast(row=>row.kind==='retirement');
      closed=retirement?.data.verified===true&&(!profile.j2||lines.findLast(row=>row.kind==='restore-retirement')?.data.verified===true);
      reason=lines.at(-1)?.kind==='staged-failure'?lines.at(-1).data.reason:undefined;
      evidenceSHA=sha256(checkedFile(evidence));
    }catch{/* A missing journal cannot settle original writes or cleanup. */}
    const target=binding.target;
    const ports=(await Promise.all([target.authPort,target.workerPort,target.storagePort].map(portClosed))).every(Boolean);
    const removed=!existsSync(target.root)&&(!profile.j2||!existsSync(profile.restoreTarget.root));
    const outcome=(unknown?'UNKNOWN':'STOPPED')+(closed&&ports?(removed?'_AND_CLEANED':'_WITH_CLOSED_PRIVATE_EVIDENCE'):'_CLEANUP_UNVERIFIED');
    const terminal={outcome,closed,ports,removed,endedAt:new Date().toISOString(),evidence,evidenceSHA,reason};
    persist(terminal);
    durableMediaJson(join(ledger,ledgerName+'.json'),{...claim,...terminal,
      receipt:formalReceipt,receiptSHA:sha256(checkedFile(formalReceipt))});
    if(closed&&ports)unlinkSync(active);
    process.exitCode=1;
  }finally{snapshot.close();}
}

const controller=new AbortController();
const stop=()=>controller.abort();
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try{await main(process.argv.slice(2),controller.signal);}
catch(error){
  process.stderr.write((/^(?:J6_(?:B|C|MEDIA)|J7)_[A-Z0-9_]+$/.test(error.message)?error.message:'J6_B_EXECUTION_STOP')+'\n');
  process.exitCode=1;
}finally{
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
}
