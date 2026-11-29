import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,rmdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {s49BindingManifest} from './binding-manifest.mjs';
import {readSafariAvatar,verifyPdfReplacement,verifySafariAccountSwitch,verifySafariAvatar,verifySeparatePdfs} from './browser-files.mjs';
import {createS49Budget,modeledJointBrowserHttp,planS49JointHttp} from './budget.mjs';
import {s49Project,s49RunNumber} from './grant-bootstrap.mjs';
import {withS49IsolatedStack} from './isolated-stack.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from './native-services.mjs';
import {verifyOwnerIsolation,verifyOwnerQualification,verifyOverwriteDenied} from './owner-isolation.mjs';
import {createS49RunControl} from './run-control.mjs';
import {stageFirstPng} from './stage-first-png.mjs';
import {prepareProjectFixtures,verifyProjectImage} from './project-image.mjs';
import {setupJointPortrait,editProjectsWithImage,verifyJointPreviewChrome,verifyJointPreviewSafari} from './joint-preview-browser.mjs';
import {checkPreviewReferences,jointPreviewObservation,reconcileProjectIntents} from './joint-preview-observation.mjs';
import {verifyJointSecurity} from './joint-preview-security.mjs';
import {openS49Browser} from './browser.mjs';
import {jointRpcs,privateTextCandidate,textCandidatePath} from './private-text-scope.mjs';

// Each allowance includes the Worker, Auth, PostgREST and Storage calls
// made by the case. Business headroom excludes original-key and close reserve.
const qualificationTail={totalProtectedHttp:28,operationEntrances:4,storageOwnerReadsAndVerifierReads:1,independentSqlObservations:4};
const safariReadCost={totalProtectedHttp:14,storageOwnerReadsAndVerifierReads:1};
const separatePdfsCost={totalProtectedHttp:64,operationEntrances:4,storageCreates:2,workerPermits:2,
  storageOwnerReadsAndVerifierReads:12,independentSqlObservations:3};
const pdfReplacementCost={totalProtectedHttp:47,operationEntrances:3,storageCreates:1,workerPermits:1,
  storageOwnerReadsAndVerifierReads:7,independentSqlObservations:2};
const safariLifecycleCost={totalProtectedHttp:110,operationEntrances:3,storageCreates:1,workerPermits:1,
  storageOwnerReadsAndVerifierReads:12,independentSqlObservations:2};
const safariAccountSwitchCost={totalProtectedHttp:18};
const projectImageCost={totalProtectedHttp:37,operationEntrances:4,storageCreates:1,workerPermits:1,
  storageOwnerReadsAndVerifierReads:3,independentSqlObservations:2};
const finalJoint=/^r(?:09|10)$/.test(s49RunNumber);
const joint=s49RunNumber==='r08'||finalJoint;
const bridgeSqlFile='s49/'+textCandidatePath.split('/').at(-1);

const runRoot='.runtime/s4-9';
const runOutput=join(runRoot,s49Project);
const rehearsalPath=join(runRoot,'development',s49RunNumber+'-bound-assembled-browser','receipt.json');
const command=process.argv[2];
assert.ok(['--check','--run'].includes(command));
assert.match(s49RunNumber,/^r(?:0[4-9]|10)$/);
const expectedMain='07cae5e1911482e217f86a69596242075e89dca6';
const binding=s49BindingManifest();
const offline=JSON.parse(execFileSync(process.execPath,['scripts/s49/preflight.mjs'],{encoding:'utf8'}));
const stockSqlInventory=JSON.stringify(offline.actualSql.filter(row=>row.file!==bridgeSqlFile));
const rehearsal=existsSync(rehearsalPath)?JSON.parse(readFileSync(rehearsalPath,'utf8')):null;
const failures=[];
if(!binding.clean)failures.push('DIRTY_CANDIDATE');
if(binding.main!==expectedMain||binding.branch!=='codex/s4-9-private-assets-storage-20261129')failures.push('BASELINE');
if(!offline.closedStorageComponent||!offline.closedNativeStack||!offline.closedGrantBootstrap)failures.push('CLOSED_STACK');
if(!joint&&(rehearsal?.result!=='ASSEMBLED_PNG_SYNTHETIC_PASS'||rehearsal.created!==1||!rehearsal.replayedOriginal||
    rehearsal.firstPngDriver?.created!==1||rehearsal.firstPngDriver?.chromeRefresh!==true||
    !/^[a-f0-9]{64}$/.test(rehearsal.firstPngDriver?.contentHash??'')||
    !/^[a-f0-9]{64}$/.test(rehearsal.firstPngDriver?.sealProofHash??'')||
    rehearsal.firstPngDriver.contentHash===rehearsal.firstPngDriver.sealProofHash||JSON.stringify(rehearsal.binding)!==JSON.stringify(binding)))failures.push('ASSEMBLED_SYNTHETIC_PNG');
for(const kind of joint?[]:['chrome','safari']){
  const path=join(runRoot,'development',s49RunNumber+'-bound-'+kind,'receipt.json');
  const checked=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;
  if(checked?.mode!=='synthetic'||!checked.loopbackListenerClosed||checked.avatar!=='PASS'||
    (kind==='safari'&&checked.safariLifecycle!=='PASS')||
    (kind==='chrome'&&checked.crossTabSavedReference!=='PASS')||
    checked.twoIndependentPdfReferences!=='PASS'||(kind==='chrome'&&checked.pdfReplacement!=='PASS')||checked.preview!=='PASS'||
    checked.projectRenameReorderAndRefresh!=='PASS'||checked.originalKeyAndAccountSwitch!=='PASS'||
    JSON.stringify(checked.binding)!==JSON.stringify(binding))failures.push('BOUND_BROWSER_SYNTHETIC_'+kind.toUpperCase());
}
let jointRehearsal;
let jointPlan;
let jointRehearsalHash;
if(joint){
  const bound=(name)=>{
    const path=join(runRoot,'development',s49RunNumber+'-'+name,'receipt.json');
    return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;
  };
  jointRehearsal=bound('bound-joint-browser');
  if(jointRehearsal)jointRehearsalHash=createHash('sha256').update(
    readFileSync(join(runRoot,'development',s49RunNumber+'-bound-joint-browser','receipt.json'))).digest('hex');
  if(jointRehearsal?.mode!=='synthetic'||jointRehearsal.jointDriver!=='PASS'||!jointRehearsal.loopbackListenerClosed||
     JSON.stringify(jointRehearsal.binding)!==JSON.stringify(binding))failures.push('BOUND_JOINT_BROWSER');
  else{
    const {assets={},batchedCollections,loginProtected,previewProtected}=jointRehearsal;
    const browser=modeledJointBrowserHttp({...jointRehearsal,assets},{complete:true});
    if(!Number.isSafeInteger(browser)||!Number.isSafeInteger(loginProtected)||loginProtected<4||loginProtected>browser||
      batchedCollections!==6||assets.upload!==2||assets.reference!==3||
      (finalJoint&&(!Number.isSafeInteger(previewProtected)||previewProtected<1||previewProtected>=browser-loginProtected)))
      failures.push('JOINT_HTTP_PLAN');
    else{
      jointPlan=planS49JointHttp({browser,loginProtected});
      if(finalJoint)jointPlan.previewProtected=previewProtected;
      if(jointPlan.spareBusinessHttp<jointPlan.browserVariance)failures.push('JOINT_HTTP_PLAN');
    }
  }
  const matrixPath=join(runRoot,'closed-private-text-matrix-'+s49RunNumber+'-bound','receipt.json');
  const matrix=existsSync(matrixPath)?JSON.parse(readFileSync(matrixPath,'utf8')):null;
  const sourceBinding={head:binding.head,main:binding.main,branch:binding.branch,clean:binding.clean,harnessSha256:binding.harnessSha256};
  if(matrix?.result!=='S49_PRIVATE_TEXT_MATRIX_PASS'||matrix.candidateSha256!==privateTextCandidate().sha256||
    JSON.stringify(matrix.binding)!==JSON.stringify(sourceBinding)||
    JSON.stringify(matrix.applicationSql)!==JSON.stringify(offline.actualSql)||
    matrix.protectedHttp!==0||matrix.objectCreates!==0||!matrix.cleanupPassed||!matrix.privateTextRestored?.restored||
    matrix.privateTextSchema?.functions!==24||!matrix.matrix?.fixturesRolledBack||
    !['closed','textOnly','fileOnly','joint','exceptions'].every(key=>matrix.matrix?.privateText?.[key]===true))
    failures.push('PRIVATE_TEXT_ROLLBACK_MATRIX');
  const review=bound('independent-review');
  const reviewLog=join(runRoot,'development',s49RunNumber+'-independent-review','run.log');
  if(review?.head!==binding.head||review.result!=='PASS'||!existsSync(reviewLog)||
    review.outputSha256!==createHash('sha256').update(readFileSync(reviewLog)).digest('hex'))failures.push('INDEPENDENT_LOCAL_REVIEW');
}
if(!offline.historicalR01Verified)failures.push('HISTORICAL_R01_EVIDENCE');
if(!offline.historicalR02Verified)failures.push('HISTORICAL_R02_EVIDENCE');
if(!offline.historicalR03Verified)failures.push('HISTORICAL_R03_EVIDENCE');
if(joint||s49RunNumber==='r07'){
  const baselineHashes=[
    '4dbb1a5653fc786c5960072ec2cacc26bbb7d93eb52512554a0452b19186ed73',
    '316fbca4d8b833408747e7994f46f08041f5ef2dd5d7dff79a67802792a61bdf',
    '63b022226f0ef928ac835f894834409bb91dcbc89055a453f866cc78467c7a2e',
  ];
  if(joint)baselineHashes.push('c3b21d6ca6cc2d4d2cb0f3e7d2ab120489c198ed86b3038b418a7c90b729e3b5');
  if(finalJoint)baselineHashes.push('7a37fc163af9586a2c34f12c0d05533ab2dd29e0b78c5d7fff9f6cc59e582a3e');
  for(const [offset,sha] of baselineHashes.entries()){
    const path=join(runRoot,'s49-private-assets-acceptance-r0'+(4+offset),'receipt.json');
    if(!existsSync(path)||createHash('sha256').update(readFileSync(path)).digest('hex')!==sha)
      failures.push('HISTORICAL_R04_R06_EVIDENCE');
  }
}
for(let index=4;index<Number(s49RunNumber.slice(1));index++){
  const earlier=join(runRoot,'s49-private-assets-acceptance-r0'+index,'receipt.json');
  const previous=existsSync(earlier)?JSON.parse(readFileSync(earlier,'utf8')):null;
  const neverInstalled=previous?.privateTextNeverInstalled===true&&
    JSON.stringify(previous.applicationSql)===stockSqlInventory;
  if(previous?.cleanupPassed!==true||previous.revoked?.closed!==true||
    (index>=8&&previous.privateTextRestored?.restored!==true&&!neverInstalled))failures.push('EARLIER_RUN_NOT_CLOSED');
}
if(!offline.nativeStorageServiceAclReady)failures.push('STORAGE_SERVICE_ACL_UNBOUND');
if(offline.formalRunsStarted||existsSync(runOutput))failures.push('SINGLE_RUN_ALREADY_RESERVED');
if(!process.env.S47_PLAYWRIGHT_MODULE||!existsSync(process.env.S47_PLAYWRIGHT_MODULE)||
    !existsSync('/usr/bin/safaridriver'))failures.push('BROWSER_DRIVERS');
const serialLock=join(runRoot,'s49-formal-acceptance-running');
if(existsSync(serialLock))failures.push('BATCH_RUN_ACTIVE');

function diagnosticValue(value){
  if(value===null||value===undefined||typeof value==='boolean'||typeof value==='number')return value??null;
  if(typeof value==='string'){
    if(/^(?:[a-f0-9-]{36}|[a-f0-9]{64}|[0-9]{1,20}|[A-Z][A-Z0-9_]{1,80}|image\/png|application\/pdf|ready|pending|committed|aborted|authenticated)$/.test(value))
      return value;
    return {kind:'string',length:value.length,sha256:createHash('sha256').update(value).digest('hex')};
  }
  if(ArrayBuffer.isView(value))return {kind:'bytes',length:value.byteLength,sha256:createHash('sha256').update(value).digest('hex')};
  if(Array.isArray(value))return {kind:'array',length:value.length};
  return {kind:typeof value};
}

const report={runId:s49Project,binding,failures,formalRunsStarted:offline.formalRunsStarted,...(joint?{jointPlan}:{}),
  rehearsalSha256:joint?jointRehearsalHash??null:rehearsal?createHash('sha256').update(readFileSync(rehearsalPath)).digest('hex'):null};
if(command==='--check'||failures.length){
  console.log(JSON.stringify(report,null,2));
  if(failures.length)process.exitCode=2;
}else{
  const budget=createS49Budget();
  let control;
  mkdirSync(serialLock,{mode:0o700});
  const {evidence,failure}=await withS49IsolatedStack({mode:'formal',label:s49Project,
    async perform(stack){
      const {output,cleanupTasks,sql,readOnly,signal}=stack;
      const cases=Object.fromEntries(['ownerDirectory','nativePng','ownerIsolation','ownerQualification','separatePdfs','safariAvatarRead',
        'safariAvatar','projectImage','pdfReplacement','directNativeDenials','textWriteInteraction','overwrite','currentPreview','safariAccountSwitch'].map(name=>[name,'NOT_RUN']));
      if(joint)Object.assign(cases,{jointProjects:'NOT_RUN',jointPrivatePreview:'NOT_RUN',jointSecurity:'NOT_RUN'});
      const progress={mode:'formal-native',...report,cases,evidence:{}};
      function persist(){
        writeFileSync(join(output,'observations.json'),JSON.stringify({...progress,budget:budget.snapshot()},null,2)+'\n',
          {mode:0o600});
      }
      function saveEvidence(name,value){progress.evidence[name]=value;if(name==='ownerDirectory'&&value.pass)cases.ownerDirectory='PASS';persist();}
      stack.evidence.caseResults=cases;
      stack.evidence.binding=binding;
      persist();
      control=createS49RunControl({sql,readOnly,countObservation:()=>budget.take('independentSqlObservations')});
      async function startSafari(){
        const safariPort=await freeLocalPort();
        const safariDriver='http://127.0.0.1:'+safariPort;
        const safari=startS49Child('/usr/bin/safaridriver',['-p',String(safariPort)],
          {env:{PATH:'/usr/bin:/bin'},path:join(output,'safari-driver.log')});
        cleanupTasks.push(async()=>{
          await stopS49Child(safari);
          assert.ok(await localSocketClosed({host:'127.0.0.1',port:safariPort}));
          saveEvidence('safariListenerClosed',true);
        });
        let safariReady=false;
        for(let i=0;i<40&&!safariReady;i++){
          signal.throwIfAborted();
          try{safariReady=(await fetch(safariDriver+'/status',{redirect:'error',signal:AbortSignal.timeout(250)})).ok;}
          catch{await wait(80);}
        }
        assert.ok(safariReady,'S49_SAFARI_DRIVER_NOT_READY');
        return safariDriver;
      }
      const pdfRun=s49RunNumber==='r05';
      const imageRun=s49RunNumber==='r06';
      const finalRun=/^r0[78]$/.test(s49RunNumber);
      let stage,pdf,safari,activeCase='nativePng';
      try{
        stage=await stageFirstPng({stack,budget,control,saveEvidence,runPng:!pdfRun&&!joint,
          prepareProjects:imageRun?prepareProjectFixtures:undefined,privateText:joint});
        if(pdfRun){
          activeCase='separatePdfs';
          assert.ok(budget.canFitBusiness(separatePdfsCost,pdfReplacementCost),'S49_PDF_BUDGET_UNAVAILABLE');
          stage.writeJournal.beginCase();
          ({pdf}=await verifySeparatePdfs({stage,readOnly,saveEvidence}));
          cases.separatePdfs='PASS';
          persist();

          activeCase='pdfReplacement';
          assert.ok(budget.canFitBusiness(pdfReplacementCost),'S49_PDF_REPLACEMENT_BUDGET_UNAVAILABLE');
          signal.throwIfAborted();
          stage.writeJournal.beginCase();
          await verifyPdfReplacement({stage,readOnly,saveEvidence,originalBytes:pdf});
          cases.pdfReplacement='PASS';
          persist();
          return 'TARGETED_NATIVE_RESULTS';
        }
        if(joint){
          activeCase='jointProjects';
          const securityCost={totalProtectedHttp:jointPlan.security,operationEntrances:3,
            explicitProjectSaves:2,storageOwnerReadsAndVerifierReads:1,independentSqlObservations:6};
          const admission=name=>saveEvidence(name,budget.snapshot().used);
          // The bound browser totals include the counted synthetic Alice login.
          assert.ok(budget.canFitBusiness({totalProtectedHttp:jointPlan.remaining+jointPlan.browserVariance,
            operationEntrances:12,storageCreates:2,workerPermits:2,storageOwnerReadsAndVerifierReads:22,
            independentSqlObservations:15,explicitProjectSaves:4}),'S49_JOINT_RUN_BUDGET_UNAVAILABLE');
          if(finalJoint)admission('jointProjectsAtAdmission');
          stage.writeJournal.beginCase();
          const projects=await editProjectsWithImage(stage.aliceBrowser,jointPreviewObservation({stage,readOnly,saveEvidence}));
          stage.png=await setupJointPortrait(stage.aliceBrowser);
          cases.jointProjects='PASS';
          cases.projectImage='PASS';
          persist();
          activeCase='jointPrivatePreview';
          if(finalJoint){
            assert.ok(budget.canFitBusiness({totalProtectedHttp:jointPlan.previewProtected+jointPlan.browserVariance,
              operationEntrances:1,storageOwnerReadsAndVerifierReads:16,independentSqlObservations:1},securityCost),
            'S49_JOINT_PREVIEW_BUDGET_UNAVAILABLE');
            admission('jointPreviewAtAdmission');
          }
          stage.writeJournal.beginCase();
          const safariDriver=await startSafari();
          safari=await openS49Browser({kind:'safari',origin:stage.usersWorker.origin,evidence:join(output,'screenshots'),safariDriver});
          cleanupTasks.push(()=>safari.close());
          await safari.native.setCookies((await stage.aliceBrowser.native.cookies()).filter(cookie=>cookie.name.startsWith('__Host-ecv-users-session')));
          await verifyJointPreviewSafari(safari,projects);
          await verifyJointPreviewChrome(stage.aliceBrowser,projects);
          if(finalJoint)checkPreviewReferences({stage,readOnly,saveEvidence,projects});
          cases.jointPrivatePreview='PASS';
          cases.currentPreview='PASS';
          persist();
          activeCase='jointSecurity';
          if(finalJoint){
            assert.ok(budget.canFitBusiness(securityCost),'S49_JOINT_SECURITY_BUDGET_UNAVAILABLE');
            admission('jointSecurityAtAdmission');
          }
          stage.writeJournal.beginCase();
          await verifyJointSecurity({stage,sql,readOnly,control,safari,saveEvidence});
          cases.jointSecurity='PASS';
          cases.ownerDirectory='PASS';
          cases.safariAccountSwitch='PASS';
          persist();
          return 'JOINT_NATIVE_RESULTS';
        }
        cases.nativePng='PASS';
        persist();
        if(finalRun){
          activeCase='safariAvatarRead';
          assert.ok(budget.canFitBusiness(safariReadCost,safariLifecycleCost,safariAccountSwitchCost),'S49_SAFARI_LIFECYCLE_BUDGET_UNAVAILABLE');
          stage.writeJournal.beginCase();
          safari=await readSafariAvatar({stage,output,cleanupTasks,saveEvidence,safariDriver:await startSafari()});
          cases.safariAvatarRead='PASS';
          persist();
          activeCase='safariAvatar';
          stage.writeJournal.beginCase();
          await verifySafariAvatar({stage,safari,readOnly,saveEvidence});
          cases.safariAvatar='PASS';
          cases.currentPreview='PASS';
          persist();
          activeCase='safariAccountSwitch';
          stage.writeJournal.beginCase();
          await verifySafariAccountSwitch({stage,safari,saveEvidence});
          cases.safariAccountSwitch='PASS';
          saveEvidence('textIntegration',{state:'NOT_RUN',reason:'S47_WRITE_GATE_INCOMPATIBLE_WITH_S49_OWNER_AND_STORAGE_SCOPE'});
          persist();
          return 'TARGETED_NATIVE_RESULTS';
        }
        if(imageRun){
          activeCase='overwrite';
          stage.writeJournal.beginCase();
          await verifyOverwriteDenied({stage,readOnly,saveEvidence,storageOrigin:stack.endpoint});
          cases.overwrite='PASS';
          persist();

          if(budget.canFitBusiness(safariReadCost,safariLifecycleCost)){
            activeCase='safariAvatarRead';
            stage.writeJournal.beginCase();
            safari=await readSafariAvatar({stage,output,cleanupTasks,saveEvidence,safariDriver:await startSafari()});
            cases.safariAvatarRead='PASS';
            persist();
            if(budget.canFitBusiness(safariLifecycleCost)){
              activeCase='safariAvatar';
              stage.writeJournal.beginCase();
              await verifySafariAvatar({stage,safari,readOnly,saveEvidence});
              cases.safariAvatar='PASS';
              cases.currentPreview='PASS';
              persist();
            }else saveEvidence('safariLifecycleSkipped',{reason:'INSUFFICIENT_BUSINESS_BUDGET',required:safariLifecycleCost});
          }else saveEvidence('safariLifecycleSkipped',{reason:'INSUFFICIENT_BUSINESS_BUDGET',required:[safariReadCost,safariLifecycleCost]});

          if(budget.canFitBusiness(projectImageCost)){
            activeCase='projectImage';
            stage.writeJournal.beginCase();
            await verifyProjectImage({stage,readOnly,saveEvidence});
            cases.projectImage='PASS';
            persist();
          }else saveEvidence('projectImageSkipped',{reason:'INSUFFICIENT_BUSINESS_BUDGET',required:projectImageCost});
          return 'TARGETED_NATIVE_RESULTS';
        }

        activeCase='ownerIsolation';
        stage.writeJournal.beginCase();
        await verifyOwnerIsolation({stage,readOnly,saveEvidence,storageOrigin:stack.endpoint});
        cases.directNativeDenials='PASS';
        cases.ownerIsolation='PASS';
        persist();

        const optional=cost=>budget.canFitBusiness(cost,qualificationTail);
        if(optional(safariReadCost)){
          activeCase='safariAvatarRead';
          stage.writeJournal.beginCase();
          safari=await readSafariAvatar({stage,output,cleanupTasks,saveEvidence,safariDriver:await startSafari()});
          cases.safariAvatarRead='PASS';
          persist();
        }
        if(optional(separatePdfsCost)){
          activeCase='separatePdfs';
          stage.writeJournal.beginCase();
          ({pdf}=await verifySeparatePdfs({stage,readOnly,saveEvidence}));
          cases.separatePdfs='PASS';
          persist();
        }
        if(pdf&&optional(pdfReplacementCost)){
          activeCase='pdfReplacement';
          stage.writeJournal.beginCase();
          await verifyPdfReplacement({stage,readOnly,saveEvidence,originalBytes:pdf});
          cases.pdfReplacement='PASS';
          persist();
        }
        if(safari&&optional(safariLifecycleCost)){
          activeCase='safariAvatar';
          stage.writeJournal.beginCase();
          await verifySafariAvatar({stage,safari,readOnly,saveEvidence});
          cases.safariAvatar='PASS';
          persist();
        }
        signal.throwIfAborted();
        activeCase='ownerQualification';
        stage.writeJournal.beginCase();
        await verifyOwnerQualification({stage,sql,readOnly,saveEvidence});
        cases.ownerQualification='PASS';
        persist();
      }catch(error){
        let recovery=progress.evidence.writeReconciliation;
        if(stage){
          budget.reconcile();
          try{recovery=await stage.writeJournal.reconcile(error);}
          catch(problem){
            saveEvidence('fileReconciliationError',problem.code??problem.name);
            recovery={state:'UNKNOWN'};
          }
          if(joint){
            let texts;
            try{texts=reconcileProjectIntents(stage,readOnly);}
            catch(problem){
              saveEvidence('projectReconciliationError',problem.code??problem.name);
              texts=stage.textIntents.filter(row=>!row.rejected).map(row=>({...row,state:'UNKNOWN'}));
            }
            saveEvidence('projectReconciliation',texts);
            if(texts.some(row=>row.state==='UNKNOWN'))recovery={state:'UNKNOWN',request:texts.find(row=>row.state==='UNKNOWN').requestId};
          }
        }
        const failedCase=activeCase==='nativePng'&&cases.ownerDirectory!=='PASS'?'ownerDirectory':activeCase;
        cases[failedCase]=recovery?.state==='UNKNOWN'?'UNKNOWN':'FAIL';
        if(typeof error.message==='string'&&/^S49_[A-Z0-9_]+$/.test(error.message))
          progress.evidence.failedCheckpoint=error.message;
        const frame=String(error.stack??'').match(/(?:scripts\/s49|lib\/assets)\/[a-z0-9-]+(?:[.]node)?[.]mjs:\d+:\d+/u)?.[0];
        progress.evidence.failure={
          case:failedCase,location:frame??null,code:error.code??error.name,
          actual:diagnosticValue(error.actual),expected:diagnosticValue(error.expected),
          operation:recovery?.request??null,nativeTrace:progress.evidence.nativeOriginalsBeforeCreate?.at(-1)?.trace??null,
          state:recovery?.state??null,budget:budget.snapshot().used,
        };
        persist();
        throw error;
      }finally{
        stack.evidence.protectedHttp=budget.snapshot().used.totalProtectedHttp;
        stack.evidence.objectCreates=budget.snapshot().used.storageCreates;
      }
      return 'TARGETED_NATIVE_RESULTS';
    },
    verifyBeforeDatabaseStop({evidence,readOnly}){
      if(control)evidence.revoked=control.observeRevoked();
      if(finalJoint&&evidence.revoked?.closed&&!evidence.privateTextRestored?.restored){
        assert.ok(!evidence.applicationSql.some(row=>row.file===bridgeSqlFile));
        budget.take('independentSqlObservations');
        assert.equal(readOnly(`SELECT to_regnamespace('s49_text_bridge') IS NULL
          AND NOT EXISTS(SELECT FROM unnest(ARRAY[${jointRpcs.map(name=>"'"+name+"'").join(',')}]) signature
            WHERE to_regprocedure(signature) IS NOT NULL)
          AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled);`),'t');
        evidence.privateTextNeverInstalled=true;
      }
      evidence.budget=budget.snapshot();
    },
  }).finally(()=>rmdirSync(serialLock));
  console.log(JSON.stringify({runId:s49Project,result:evidence.result,cases:evidence.caseResults,cleanup:evidence.cleanupPassed}));
  if(failure)process.exitCode=1;
}
