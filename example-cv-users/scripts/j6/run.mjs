import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {closeSync,existsSync,mkdirSync,mkdtempSync,openSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {checkedFile,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {buildFromCommit} from '../j3-j4/artifact.mjs';
import {stageJ5Execution} from '../j5/execution-snapshot.mjs';
import {createReceipt,privateJson} from '../shared/joint-local-candidate.mjs';
import {assertJ6FreshTarget,collectJ6Binding,j6Root,readJ6Binding,verifyJ6Approval} from './execution-binding.mjs';
import {j6aNativeRun,j6aNativeTarget} from './native-target.mjs';
import {bindJ6Screenshots,checkJ6Evidence,checkJ6PrivateDirectory,readJ6Evidence,unresolvedJ6Evidence} from './scene-evidence.mjs';

async function executeStaged({directory,binding,snapshot,signal,run,mode,approvalSHA}){
  const log=openSync(join(directory,'native-execution.log'),'wx',0o600);
  let cancel;
  try{
    signal.throwIfAborted();
    const child=spawn(process.execPath,['scripts/j6/staged-run.mjs'],{cwd:snapshot.staged,
      env:{...safeEnv,PATH:dirname(process.execPath)+':/usr/bin:/bin'},stdio:['pipe',log,log]});
    let failure;
    child.once('error',error=>{failure=error;});
    const closed=new Promise(resolve=>child.once('close',(...result)=>resolve(result)));
    cancel=()=>child.kill('SIGTERM');
    signal.addEventListener('abort',cancel,{once:true});
    child.stdin.on('error',()=>{});
    const build={sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker};
    child.stdin.end(JSON.stringify({run,directory,mode,build,expectedStock:binding.stock,approvalSHA}));
    const status=await closed;
    if(failure)throw failure;
    assert.deepEqual(status,[0,null],'J6_A_EXECUTION_STAGED_STOP');
  }finally{
    if(cancel)signal.removeEventListener('abort',cancel);
    closeSync(log);
  }
}

const writePrivate=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});

async function main([mode,run,...args],signal){
  assert.ok(['--build','--rehearse','--bind','--recheck','--execute'].includes(mode),'J6_A_EXECUTION_USAGE');
  assert.match(run,j6aNativeRun);
  const root=join(j6Root,run),buildDirectory=join(j6Root,run+'-bound-build');
  const buildRecord=join(buildDirectory,'binding.json');
  if(mode==='--build'){
    assert.equal(args.length,0);
    assert.ok(!existsSync(root),'J6_A_CANDIDATE_EXISTS');
    const build=buildFromCommit(run);
    writePrivate(buildRecord,build);
    console.log(JSON.stringify(build));
    return;
  }
  if(mode==='--rehearse'||mode==='--bind'){
    assert.equal(args.length,mode==='--rehearse'?2:4,'J6_A_REHEARSAL_ARGS');
    assert.ok(!existsSync(root),'J6_A_CANDIDATE_EXISTS');
    checkJ6PrivateDirectory(buildDirectory);
    const built=privateJson(buildRecord,buildDirectory);
    assert.equal(built.directory,join(buildDirectory,'dist'));
    assert.equal(built.log,join(buildDirectory,'build.log'));
    checkedFile(built.log,built.logSHA256);
    const [priorConfig,candidateBase]=args.slice(0,2).map(path=>realpathSync(path));
    const options={run,priorConfig,candidateBase,workerDirectory:built.directory,
      ...(mode==='--bind'?{developmentRun:args[2],developmentEvidence:realpathSync(args[3])}:{})};
    const binding=await (mode==='--rehearse'?collectJ6Binding(options):readJ6Binding(options));
    assert.equal(binding.sourceHead,built.sourceHead,'J6_A_BUILD_HEAD');
    assert.equal(binding.sourceTree,built.sourceTree,'J6_A_BUILD_TREE');
    if(mode==='--bind'){
      mkdirSync(root,{mode:0o700});
      const bindingSHA=sha256(JSON.stringify(binding));
      writePrivate(join(root,'candidate.json'),{binding,bindingSHA,realRun:'NOT_RUN'});
      console.log(JSON.stringify({run,sourceHead:binding.sourceHead,bindingSHA,workerSHA:binding.pinnedRuntime.worker.entry,
        inputsSHA:sha256(JSON.stringify(binding.inputs)),stage:binding.ready}));
      return;
    }
    const developmentRun='j6-a-'+randomBytes(8).toString('hex');
    assert.notEqual(developmentRun,run);
    await assertJ6FreshTarget(developmentRun);
    const directory=mkdtempSync(join(j6Root,run+'.development.'));
    const snapshot=await stageJ5Execution(directory,binding,{signal});
    try{
      await executeStaged({directory,binding,snapshot,signal,run:developmentRun,mode:'DEVELOPMENT'});
      const evidence=join(directory,developmentRun+'-scene.jsonl');
      const build={sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker};
      const {usage}=checkJ6Evidence(readJ6Evidence(evidence,developmentRun),build,'DEVELOPMENT');
      bindJ6Screenshots(evidence,developmentRun);
      console.log(JSON.stringify({developmentRun,evidence,build,usage,status:'DEVELOPMENT_PASS_CLEANED'}));
    }finally{snapshot.close();}
    return;
  }

  checkJ6PrivateDirectory(root);
  const candidate=privateJson(join(root,'candidate.json'),root);
  const {binding,bindingSHA}=candidate;
  assert.equal(binding.run,run,'J6_A_CANDIDATE_RUN');
  assert.equal(bindingSHA,sha256(JSON.stringify(binding)),'J6_A_CANDIDATE_DIGEST');
  assert.ok(!existsSync(join(root,run+'.json')),'J6_A_ALREADY_STARTED');
  assert.deepEqual(await readJ6Binding(binding),binding,'J6_A_CANDIDATE_DRIFT');
  let approval;
  if(mode==='--execute'){
    assert.ok(args.length===1&&/^[a-f0-9]{64}$/.test(args[0]),'J6_A_APPROVAL_REQUIRED');
    approval=privateJson(join(root,'approval.json'),root,args[0]);
    verifyJ6Approval(candidate,approval);
  }else assert.equal(args.length,0);
  const snapshot=await stageJ5Execution(root,binding,{signal});
  let persist;
  const evidence=join(root,run+'-scene.jsonl');
  try{
    signal.throwIfAborted();
    if(mode==='--recheck'){console.log('J6_A_CLOSED_BINDINGS_CONFIRMED');return;}
    await assertJ6FreshTarget(run);
    signal.throwIfAborted();
    assert.ok(Date.parse(approval.expiresAt)>Date.now(),'J6_A_APPROVAL_EXPIRED');
    persist=createReceipt(root,approval,args[0]);
    await executeStaged({directory:root,binding,snapshot,signal,run,mode:'FORMAL',approvalSHA:args[0]});
    const build={sourceHead:binding.sourceHead,...binding.pinnedRuntime.worker};
    const {usage}=checkJ6Evidence(readJ6Evidence(evidence,run),build,'FORMAL');
    const screenshots=bindJ6Screenshots(evidence,run);
    signal.throwIfAborted();
    snapshot.close();
    persist({outcome:'J6_A_NATIVE_PASS_CLEANED',endedAt:new Date().toISOString(),evidence,evidenceSHA:sha256(checkedFile(evidence)),screenshots,usage});
    console.log('J6_A_NATIVE_PASS_CLEANED');
  }catch(error){
    if(!persist)throw error;
    const target=j6aNativeTarget(run);
    let unknown=true,nativeClosed=false;
    try{
      const events=readJ6Evidence(evidence,run);
      unknown=unresolvedJ6Evidence(events);
      nativeClosed=events.at(-1)?.kind==='retirement'&&events.at(-1).data.verified===true;
    }catch{/* A missing or unreadable journal cannot settle an original. */}
    const listenersClosed=(await Promise.all([target.workerPort,target.authPort].map(portClosed))).every(Boolean);
    const targetRemoved=!existsSync(target.root);
    const suffix=listenersClosed&&nativeClosed?(targetRemoved?'AND_CLEANED':'WITH_CLOSED_PRIVATE_EVIDENCE'):'CLEANUP_UNVERIFIED';
    persist({outcome:(unknown?'UNKNOWN_':'STOPPED_')+suffix,endedAt:new Date().toISOString(),evidence,
      listenersClosed,nativeClosed,targetRemoved});
    process.exitCode=1;
  }finally{snapshot.close();}
}

const controller=new AbortController();
const stop=()=>controller.abort();
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
try{await main(process.argv.slice(2),controller.signal);}
catch(error){
  process.stderr.write((/^J6_A_[A-Z0-9_]+$/.test(error.message)?error.message:'J6_A_EXECUTION_STOP')+'\n');
  process.exitCode=1;
}finally{
  process.off('SIGINT',stop);
  process.off('SIGTERM',stop);
}
