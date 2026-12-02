import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {closeSync,existsSync,lstatSync,mkdirSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {once} from 'node:events';
import {setImmediate as settleSignals} from 'node:timers/promises';
import {app,checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {buildFromCommit} from '../j3-j4/artifact.mjs';
import {createReceipt,privateJson} from '../shared/joint-local-candidate.mjs';
import {checkJ5SceneEvidence,j5CandidateRoot,readJ5Binding,readJ5SceneEvidence,verifyJ5ExecutionApproval}
  from './execution-binding.mjs';
import {j5NativeTarget} from './native-target.mjs';
import {stageJ5Execution} from './execution-snapshot.mjs';

function checkPrivate(root){
  const info=lstatSync(root);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&(info.mode&0o777)===0o700
    &&realpathSync(root)===root,'J5_EXECUTION_PRIVATE_ROOT');
}

async function executeStaged({root,binding,snapshot,signal}){
  const log=openSync(join(root,'native-execution.log'),'wx',0o600);
  let child;
  let cancel;
  try{
    signal.throwIfAborted();
    child=spawn(process.execPath,['scripts/j5/staged-run.mjs'],{cwd:snapshot.staged,
      env:{...safeEnv,PATH:dirname(process.execPath)+':/usr/bin:/bin'},stdio:['pipe',log,log]});
    cancel=()=>child.kill('SIGTERM');
    signal.addEventListener('abort',cancel,{once:true});
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify({run:binding.run,directory:root,sourceHead:binding.sourceHead}));
    const [status]=await once(child,'exit');
    assert.equal(status,0,'J5_EXECUTION_STAGED_STOP');
  }finally{
    if(cancel)signal.removeEventListener('abort',cancel);
    closeSync(log);
  }
}

function stopController(){
  const controller=new AbortController();
  const stop=()=>controller.abort();
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
  return {signal:controller.signal,close(){
    process.off('SIGINT',stop);
    process.off('SIGTERM',stop);
  }};
}

async function main([mode,run,...args]){
  assert.ok(['--build','--bind','--recheck','--execute'].includes(mode),'J5_EXECUTION_USAGE');
  const root=j5CandidateRoot(run);
  const buildDirectory=join(app,'.runtime/s3-s4-joint/J5',run+'-bound-build');
  const buildRecord=join(buildDirectory,'binding.json');
  if(mode==='--build'){
    assert.equal(args.length,0);
    assert.equal(existsSync(root),false,'J5_EXECUTION_CANDIDATE_EXISTS');
    const built=buildFromCommit(run);
    writeFileSync(buildRecord,JSON.stringify(built,null,2)+'\n',{mode:0o600,flag:'wx'});
    process.stdout.write(JSON.stringify(built)+'\n');
    return;
  }
  if(mode==='--bind'){
    assert.equal(args.length,3,'J5_EXECUTION_BIND_ARGS');
    const [priorConfig,candidateBase,developmentEvidence]=args.map(path=>realpathSync(path));
    checkJ5SceneEvidence(readJ5SceneEvidence(developmentEvidence));
    assert.equal(existsSync(root),false,'J5_EXECUTION_CANDIDATE_EXISTS');
    checkPrivate(buildDirectory);
    const built=privateJson(buildRecord,buildDirectory);
    assert.equal(built.directory,join(buildDirectory,'dist'),'J5_EXECUTION_BUILD_DIRECTORY');
    assert.equal(built.log,join(buildDirectory,'build.log'),'J5_EXECUTION_BUILD_LOG');
    checkedFile(built.log,built.logSHA256);
    const binding=await readJ5Binding({run,priorConfig,candidateBase,workerDirectory:built.directory,developmentEvidence});
    assert.equal(binding.sourceHead,built.sourceHead,'J5_EXECUTION_BUILD_HEAD');
    assert.equal(binding.sourceTree,built.sourceTree,'J5_EXECUTION_BUILD_TREE');
    mkdirSync(root,{mode:0o700});
    checkPrivate(root);
    const candidate={binding,bindingSHA:sha256(JSON.stringify(binding)),realRun:'NOT_RUN'};
    writeFileSync(join(root,'candidate.json'),JSON.stringify(candidate,null,2)+'\n',{mode:0o600,flag:'wx'});
    process.stdout.write(JSON.stringify({run,path:join(root,'candidate.json'),sourceHead:binding.sourceHead,
      bindingSHA:candidate.bindingSHA,workerSHA:binding.pinnedRuntime.worker.entry,
      inputsSHA:sha256(JSON.stringify(binding.inputs)),stage:binding.ready})+'\n');
    return;
  }
  checkPrivate(root);
  const candidate=privateJson(join(root,'candidate.json'),root);
  const {binding,bindingSHA}=candidate;
  assert.equal(binding.run,run,'J5_EXECUTION_RUN_BOUND');
  assert.equal(existsSync(join(root,run+'.json')),false,'J5_EXECUTION_ALREADY_STARTED');
  if(mode==='--recheck'){
    assert.equal(args.length,0);
    assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J5_EXECUTION_BINDING_DIGEST');
    assert.deepEqual(await readJ5Binding(binding),binding,'J5_EXECUTION_DRIFT');
    const controller=stopController();
    let snapshot;
    try{
      snapshot=stageJ5Execution(root,binding);
      await settleSignals();
      controller.signal.throwIfAborted();
    }finally{
      controller.close();
      snapshot?.close();
    }
    process.stdout.write('J5_CLOSED_BINDINGS_CONFIRMED\n');
    return;
  }
  assert.ok(args.length===1&&/^[a-f0-9]{64}$/.test(args[0]),'J5_EXECUTION_APPROVAL_REQUIRED');
  const approval=privateJson(join(root,'approval.json'),root,args[0]);
  await verifyJ5ExecutionApproval(candidate,approval);
  const controller=stopController();
  const {signal}=controller;
  let persist,snapshot;
  try{
    snapshot=stageJ5Execution(root,binding);
    await settleSignals();
    signal.throwIfAborted();
    assert.ok(Date.parse(approval.expiresAt)>Date.now(),'J5_EXECUTION_APPROVAL_EXPIRED');
    persist=createReceipt(root,approval,args[0]);
    await executeStaged({root,binding,snapshot,signal});
    const evidencePath=join(root,run+'-scene.jsonl');
    const evidence=checkJ5SceneEvidence(readJ5SceneEvidence(evidencePath));
    assert.ok(!signal.aborted,'J5_EXECUTION_SCENE_ABORTED');
    snapshot.close();
    persist({outcome:'J5_NATIVE_PASS_CLEANED',endedAt:new Date().toISOString(),
      evidence:evidencePath,evidenceSHA:sha256(checkedFile(evidencePath)),usage:evidence.usage});
    process.stdout.write('J5_NATIVE_PASS_CLEANED\n');
  }catch(error){
    if(!persist)throw error;
    const target=j5NativeTarget(run);
    const listenersClosed=(await Promise.all([target.workerPort,target.authPort,target.storagePort].map(portClosed))).every(Boolean);
    const scenePath=join(root,run+'-scene.jsonl');
    let lines=[],rpcLines=[],evidenceUnreadable=false;
    try{
      if(existsSync(scenePath))lines=readJ5SceneEvidence(scenePath);
      const rpcPath=join(root,run+'-rpc.jsonl');
      if(existsSync(rpcPath))rpcLines=readJ5SceneEvidence(rpcPath);
    }catch{evidenceUnreadable=true;}
    const originals=new Map();
    for(const row of rpcLines)originals.set(row.requestId,row.state);
    for(const row of lines.filter(row=>row.kind==='baseline'&&row.evidence.requestId))
      originals.set(row.evidence.requestId,row.evidence.state);
    const unknown=evidenceUnreadable||[...originals.values()].some(state=>['UNKNOWN','dispatching'].includes(state));
    const nativeClosed=lines.at(-1)?.evidence?.close?.verified===true;
    const targetRemoved=!existsSync(target.root);
    const terminal=listenersClosed&&nativeClosed&&targetRemoved?'STOPPED_AND_CLEANED':
      listenersClosed&&nativeClosed?'STOPPED_WITH_CLOSED_PRIVATE_EVIDENCE':'STOPPED_CLEANUP_UNVERIFIED';
    const outcome=unknown?terminal.replace('STOPPED','UNKNOWN'):terminal;
    persist({outcome,endedAt:new Date().toISOString(),failure:{type:error.name,
      code:/^J5_[A-Z_]+$/.test(error.message)?error.message:null},listenersClosed,nativeClosed,targetRemoved});
    process.exitCode=1;
  }finally{
    controller.close();
    snapshot?.close();
  }
}

main(process.argv.slice(2)).catch(error=>{
  process.stderr.write((/^J5_[A-Z_]+$/.test(error.message)?error.message:'J5_EXECUTION_STOP')+'\n');
  process.exitCode=1;
});
