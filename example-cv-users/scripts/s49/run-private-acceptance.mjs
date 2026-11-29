import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {s49BindingManifest} from './binding-manifest.mjs';
import {readSafariAvatar,verifyPdfReplacement,verifySafariAvatar,verifySeparatePdfs} from './browser-files.mjs';
import {createS49Budget} from './budget.mjs';
import {s49Project} from './grant-bootstrap.mjs';
import {withS49IsolatedStack} from './isolated-stack.mjs';
import {freeLocalPort,localSocketClosed,startS49Child,stopS49Child} from './native-services.mjs';
import {verifyOwnerIsolation,verifyOwnerQualification} from './owner-isolation.mjs';
import {createS49RunControl} from './run-control.mjs';
import {stageFirstPng} from './stage-first-png.mjs';

// Each allowance includes the Worker, Auth, PostgREST and Storage calls
// made by the case. Business headroom excludes original-key and close reserve.
const qualificationTail={totalProtectedHttp:28,operationEntrances:4,storageOwnerReadsAndVerifierReads:1,independentSqlObservations:4};
const safariReadCost={totalProtectedHttp:14,storageOwnerReadsAndVerifierReads:1};
const separatePdfsCost={totalProtectedHttp:64,operationEntrances:4,storageCreates:2,workerPermits:2,
  storageOwnerReadsAndVerifierReads:12,independentSqlObservations:3};
const pdfReplacementCost={totalProtectedHttp:47,operationEntrances:3,storageCreates:1,workerPermits:1,
  storageOwnerReadsAndVerifierReads:7,independentSqlObservations:2};
const safariLifecycleCost={totalProtectedHttp:60,operationEntrances:3,storageCreates:1,workerPermits:1,
  storageOwnerReadsAndVerifierReads:9,independentSqlObservations:2};

const runRoot='.runtime/s4-9';
const runOutput=join(runRoot,s49Project);
const rehearsalPath=join(runRoot,'development','r03-bound-assembled-browser','receipt.json');
const command=process.argv[2];
assert.ok(['--check','--run'].includes(command));
const expectedMain='07cae5e1911482e217f86a69596242075e89dca6';
const binding=s49BindingManifest();
const offline=JSON.parse(execFileSync(process.execPath,['scripts/s49/preflight.mjs'],{encoding:'utf8'}));
const rehearsal=existsSync(rehearsalPath)?JSON.parse(readFileSync(rehearsalPath,'utf8')):null;
const failures=[];
if(!binding.clean)failures.push('DIRTY_CANDIDATE');
if(binding.main!==expectedMain||binding.branch!=='codex/s4-9-private-assets-storage-20261129')failures.push('BASELINE');
if(!offline.closedStorageComponent||!offline.closedNativeStack||!offline.closedGrantBootstrap)failures.push('CLOSED_STACK');
if(rehearsal?.result!=='ASSEMBLED_PNG_SYNTHETIC_PASS'||rehearsal.created!==1||!rehearsal.replayedOriginal||
    rehearsal.firstPngDriver?.created!==1||rehearsal.firstPngDriver?.chromeRefresh!==true||
    !/^[a-f0-9]{64}$/.test(rehearsal.firstPngDriver?.contentHash??'')||
    !/^[a-f0-9]{64}$/.test(rehearsal.firstPngDriver?.sealProofHash??'')||
    rehearsal.firstPngDriver.contentHash===rehearsal.firstPngDriver.sealProofHash||JSON.stringify(rehearsal.binding)!==JSON.stringify(binding))failures.push('ASSEMBLED_SYNTHETIC_PNG');
for(const kind of ['chrome','safari']){
  const path=join(runRoot,'development','r03-bound-'+kind,'receipt.json');
  const checked=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;
  if(checked?.mode!=='synthetic'||!checked.loopbackListenerClosed||checked.avatar!=='PASS'||
    checked.twoIndependentPdfReferences!=='PASS'||(kind==='chrome'&&checked.pdfReplacement!=='PASS')||checked.preview!=='PASS'||
    checked.projectRenameReorderAndRefresh!=='PASS'||checked.originalKeyAndAccountSwitch!=='PASS'||
    JSON.stringify(checked.binding)!==JSON.stringify(binding))failures.push('BOUND_BROWSER_SYNTHETIC_'+kind.toUpperCase());
}
if(!offline.historicalR01Verified)failures.push('HISTORICAL_R01_EVIDENCE');
if(!offline.historicalR02Verified)failures.push('HISTORICAL_R02_EVIDENCE');
if(!offline.nativeStorageServiceAclReady)failures.push('STORAGE_SERVICE_ACL_UNBOUND');
if(offline.formalRunsStarted||existsSync(runOutput))failures.push('SINGLE_RUN_ALREADY_RESERVED');
if(!process.env.S47_PLAYWRIGHT_MODULE||!existsSync(process.env.S47_PLAYWRIGHT_MODULE)||
    !existsSync('/usr/bin/safaridriver'))failures.push('BROWSER_DRIVERS');
const report={runId:s49Project,binding,failures,formalRunsStarted:offline.formalRunsStarted,
  rehearsalSha256:rehearsal?createHash('sha256').update(readFileSync(rehearsalPath)).digest('hex'):null};
if(command==='--check'||failures.length){
  console.log(JSON.stringify(report,null,2));
  if(failures.length)process.exitCode=2;
}else{
  const budget=createS49Budget();
  let control;
  const {evidence,failure}=await withS49IsolatedStack({mode:'formal',label:s49Project,
    async perform(stack){
      const {output,cleanupTasks,sql,readOnly,signal}=stack;
      const cases=Object.fromEntries(['ownerDirectory','nativePng','ownerIsolation','ownerQualification','separatePdfs','safariAvatarRead',
        'safariAvatar','projectImage','pdfReplacement','directNativeDenials','textWriteInteraction'].map(name=>[name,'NOT_RUN']));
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
      let stage,pdf,safari,activeCase='nativePng';
      try{
        stage=await stageFirstPng({stack,budget,control,saveEvidence});
        cases.nativePng='PASS';
        persist();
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
          recovery=await stage.writeJournal.reconcile(error);
        }
        const failedCase=activeCase==='nativePng'&&cases.ownerDirectory!=='PASS'?'ownerDirectory':activeCase;
        cases[failedCase]=recovery?.state==='UNKNOWN'?'UNKNOWN':'FAIL';
        if(typeof error.message==='string'&&/^S49_[A-Z0-9_]+$/.test(error.message))
          progress.evidence.failedCheckpoint=error.message;
        persist();
        throw error;
      }finally{
        stack.evidence.protectedHttp=budget.snapshot().used.totalProtectedHttp;
        stack.evidence.objectCreates=budget.snapshot().used.storageCreates;
      }
      return 'TARGETED_NATIVE_RESULTS';
    },
    verifyBeforeDatabaseStop({evidence}){
      if(control)evidence.revoked=control.observeRevoked();
      evidence.budget=budget.snapshot();
    },
  });
  console.log(JSON.stringify({runId:s49Project,result:evidence.result,cases:evidence.caseResults,cleanup:evidence.cleanupPassed}));
  if(failure)process.exitCode=1;
}
