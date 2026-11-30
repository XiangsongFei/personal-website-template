import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {appendFileSync,existsSync,fstatSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync,rmdirSync,writeFileSync} from 'node:fs';
import {Agent} from 'node:https';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readStrictLocalIdentity,strictLocalTls} from '../s49/local-tls.mjs';
import {createShareResponseAudit} from './response-audit.mjs';
import {closeLegacyPublicationAcl,shareSqlInventory} from './scope.mjs';
import {hash} from './scenarios.mjs';
import {approvedShareRunName} from './run-label.mjs';

const runtime='.runtime/s4-11-share';
const [mode,label]=process.argv.slice(2);
const targeted=label==='s411-share-reauth-r01';
const responseOnly=label==='s411-share-final-evidence-r02';
const finalEvidence=responseOnly||label==='s411-share-final-evidence-r01';
assert.ok(mode==='--rehearse'||mode==='--run','Select the rehearsal or an authorized isolated run');
// The Storage shared modules bind a fixture project at import time. The
// environment identity is set by the caller and checked against the label.
if(mode==='--run'){
  assert.match(label,approvedShareRunName);
  assert.equal(process.env.S411_SHARE_ACCEPTANCE_RUN,label);
}else assert.ok(label===undefined||targeted||finalEvidence);
if(finalEvidence)assert.ok(strictLocalTls,'Final evidence requires strict TLS in both browsers');
assert.equal(process.cwd(),fileURLToPath(new URL('../../',import.meta.url)).replace(/\/$/,''));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const inventory=shareSqlInventory();
const stockRoot='../../s4-9-private-assets-storage-20261129/example-cv-users/.runtime/s4-9';
const historicFile=join(stockRoot,'s49-private-assets-acceptance-r09/receipt.json');
const historic=JSON.parse(readFileSync(historicFile));
assert.ok(historic.cleanupPassed&&historic.revoked?.closed);
const binding={
  source:git('rev-parse','HEAD'),
  baseline:git('rev-parse','740cfe872c6c8cebe173f9c9a76799a5d1c72cb2'),
  historicalS49:hash(readFileSync(historicFile)),
  sql:inventory.map(({body,...item})=>({...item,invocationSha256:hash(body)})),
  closedLegacyAclSha256:hash(closeLegacyPublicationAcl),
  node:process.version,
  browserModule:hash(readFileSync(realpathSync(process.env.S47_PLAYWRIGHT_MODULE))),
  ...(targeted||finalEvidence?{scenario:label}:{}),
};
assert.equal(binding.node,'v24.22.1');
const drivers=git('ls-files','-c','-o','--exclude-standard','scripts/s411-share','scripts/s49','tests/fixtures/pdf-share.mjs');
binding.driver=hash(drivers.split('\n').sort().map(path=>path+':'+hash(readFileSync(path))).join('\n'));
const files=readdirSync('dist',{recursive:true}).sort().filter(file=>lstatSync(join('dist',file)).isFile());
assert.ok(files.some(file=>file==='server/index.js')&&files.some(file=>file.startsWith('client/')));
binding.artifact=hash(files.map(path=>path+':'+hash(readFileSync(join('dist',path)))).join('\n'));
let safariDownloadDirectory;
if(targeted||finalEvidence){
  const saved=[
    ['s411-share-acceptance-r01','ee8f6b99e5ff1fa70b0d95ab2c8467416cecd13559143c12d55220d82fe6e629'],
    ['s411-share-acceptance-r02','ca27803ec42a78fabfb6017b4a01ffd0912ea85f0b81de2c0f38e8776468f985'],
    ...(finalEvidence?[['s411-share-reauth-r01','b280b3ee0518b05f8cb9d095403f05722e02487486eec3b644ba9332ee3ee31f']]:[]),
    ...(responseOnly?[['s411-share-final-evidence-r01','657a48941b126bb5832cc28cc2838a5b32b2da327a5e390ecc12eb3cdc7a8963']]:[]),
  ];
  const previousArtifacts={};
  binding.priorReceipts=Object.fromEntries(saved.map(([name,expected])=>{
    const contents=readFileSync(join(runtime,name,'receipt.json'));
    assert.equal(hash(contents),expected);
    const receipt=JSON.parse(contents);
    assert.ok(receipt.cleanupPassed&&receipt.temporaryRootRemoved&&receipt.listenerClosed&&receipt.databaseStopped);
    if(name!=='s411-share-acceptance-r01'){
      if(mode==='--run'&&!finalEvidence)assert.equal(binding.artifact,receipt.binding.artifact,'product artifact differs from inherited native evidence');
      assert.deepEqual(binding.sql,receipt.binding.sql,'candidate SQL differs from inherited native evidence');
      previousArtifacts[name]=receipt.binding.artifact;
    }
    return [name,expected];
  }));
  const prior=JSON.parse(readFileSync(join(runtime,saved[1][0],'receipt.json')));
  const stock=join(stockRoot,'storage-source-v1.98.0');
  assert.equal(hash(readFileSync(join(stock,'dist/start/server.js'))),prior.storageEntrySha256);
  assert.equal(execFileSync('/private/var/tmp/ecv-s37-pg-build.mjCv9PFm/installed/bin/postgres',['--version'],{encoding:'utf8'}).trim(),prior.postgres);
  if(process.env.S411_SAFARI_DOWNLOAD_DIR){
    const allowed=join(realpathSync(runtime),finalEvidence?'s411-share-final-evidence-downloads':'s411-share-reauth-downloads');
    assert.equal(realpathSync(process.env.S411_SAFARI_DOWNLOAD_DIR),allowed);
    const status=lstatSync(allowed);
    assert.ok(status.isDirectory()&&!status.isSymbolicLink()&&status.uid===process.getuid()&&(status.mode&0o077)===0);
    assert.deepEqual(readdirSync(allowed),[]);
    if(!finalEvidence){
      const configured=execFileSync('/usr/bin/defaults',['read','com.apple.Safari','DownloadsPath'],{encoding:'utf8'}).trim();
      assert.equal(realpathSync(configured.startsWith('~/')?join(process.env.HOME,configured.slice(2)):configured),allowed);
    }
    safariDownloadDirectory=allowed;
  }
  binding.safariDiskDestination=Boolean(safariDownloadDirectory);
  if(finalEvidence){
    if(responseOnly){
      assert.equal(safariDownloadDirectory,undefined,'Safari system download has inherited evidence');
      assert.equal(binding.artifact,previousArtifacts['s411-share-final-evidence-r01'],'Frozen native artifact differs');
      const previous=readFileSync(join(runtime,'s411-share-final-evidence-r01','observations.json'));
      assert.equal(hash(previous),'aea3c49568bffcac5a38ae63ef718b8c3b84e6feee8a07c81bec3ad6fc839c0c');
      const manifest=JSON.parse(readFileSync(join(runtime,'final-evidence-build-manifest.json')));
      assert.deepEqual(Object.fromEntries(files.map(path=>[path,hash(readFileSync(join('dist',path)))])),manifest);
    }else assert.ok(safariDownloadDirectory,'Safari requires the dedicated test download directory');
    const differences=git('diff','--name-only','60ae667d..HEAD').split('\n').filter(Boolean);
    assert.ok(differences.every(path=>/^(example-cv-users\/(scripts|tests)\/|resume-users\/S4\/S4\.11-SHARE\/)/.test(path)),
      'Inherited native evidence requires unchanged product source, SQL and dependencies');
    binding.previousArtifacts=previousArtifacts;
    binding.buildId=readFileSync('dist/server/BUILD_ID','utf8').trim();
    binding.lockfile=hash(readFileSync('package-lock.json'));
    binding.tlsFingerprint=readStrictLocalIdentity().fingerprint;
  }
}

function saveStore(output){
  const report={binding,mode,results:{}};
  function save(key,value){
    report.results[key]=value;
    const temporary=join(output,'.observations.tmp');
    writeFileSync(temporary,JSON.stringify(report,null,2)+'\n',{mode:0o600});
    renameSync(temporary,join(output,'observations.json'));
  }
  const recordCapture=entry=>appendFileSync(join(output,'response-capture.ndjson'),JSON.stringify(entry)+'\n',{mode:0o600});
  return {save,report,recordCapture};
}
function diagnostics(error){
  const safe=value=>typeof value==='number'||typeof value==='boolean'?value:
    typeof value==='string'?{length:value.length,sha256:hash(value)}:undefined;
  return {name:error?.name,code:error?.code,expected:safe(error?.expected),actual:safe(error?.actual),
    source:error?.stack?.split('\n').filter(line=>line.includes(' at ')).slice(0,7),
    ...(error?.message?{messageHash:hash(error.message)}:{})};
}

if(mode==='--rehearse'){
  const output=mkdtempSync(join(runtime,'driver-rehearsal-'));
  const {save,report,recordCapture}=saveStore(output);
  const {rehearseShare}=await import('./rehearsal.mjs');
  try{
    await rehearseShare({output,save,targeted,finalEvidence,responseOnly,safariDownloadDirectory,recordCapture:responseOnly?recordCapture:undefined});
    assert.equal(report.results.scenario.pass,true);
    if(responseOnly){
      execFileSync(process.execPath,['--test','tests/pdf-share-clock.test.mjs','tests/pdf-share-response-audit.test.mjs']);
      const stopped=mkdtempSync(join(runtime,'driver-stop-rehearsal-'));
      const proof=saveStore(stopped);
      await rehearseShare({output:stopped,save:proof.save,finalEvidence,responseOnly,recordCapture:proof.recordCapture,proveStop:true});
      assert.ok(proof.report.results.chromeRecipientBytes.verified&&proof.report.results.stopAfterFirstBrowser);
      const partial=proof.report.results.stoppedResponseAudit;
      assert.equal(partial.completed,false);
      assert.ok(partial.workerResponses.scanned>0);
      assert.deepEqual(partial.workerResponses.matches,[]);
      assert.ok(proof.report.results.rehearsalCleanup.resources.every(state=>state==='fulfilled'));
      save('responsePreflight',{passed:true,clockAndCaptureTests:true,stopRehearsal:stopped,
        stoppedObservationsSha256:hash(readFileSync(join(stopped,'observations.json')))});
    }else if(finalEvidence){
      assert.ok(report.results.safariDownloadBoundary?.osSaveObserved);
      assert.deepEqual(readdirSync(safariDownloadDirectory),[],'Synthetic Safari downloads must be removed');
    }
    save('result','SYNTHETIC_REPLAY_PASS');
    writeFileSync(join(runtime,'current-driver-rehearsal.json'),JSON.stringify({output,binding,pass:true},null,2)+'\n',{mode:0o600});
    console.log('SYNTHETIC_REPLAY_PASS',output);
  }catch(error){
    const proof=diagnostics(error);
    save('failure',proof);
    console.log('SYNTHETIC_REPLAY_FAIL',output,JSON.stringify(proof));
    if(process.env.S411_SHARE_REHEARSAL_DIAGNOSTICS==='1')console.error(error);
    process.exitCode=1;
  }
}else{
  const output=join(runtime,label);
  const workerLog=responseOnly?join(runtime,'final-evidence-r02-native-stdio.log'):finalEvidence?join(runtime,'final-evidence-native-stdio.log'):
    targeted?join(runtime,'reauth-native-stdio.log'):undefined;
  if(workerLog){
    const log=lstatSync(workerLog);
    const stdout=fstatSync(process.stdout.fd);
    assert.ok(log.isFile()&&!log.isSymbolicLink()&&(log.mode&0o077)===0&&log.uid===process.getuid());
    assert.deepEqual([log.dev,log.ino],[stdout.dev,stdout.ino],'Worker stdout must be in the private audit log');
  }
  const rehearsal=JSON.parse(readFileSync(join(runtime,'current-driver-rehearsal.json')));
  assert.equal(rehearsal.pass,true);
  assert.deepEqual(rehearsal.binding,binding);
  assert.equal(git('status','--porcelain=v1'),'','The bound source must be committed and clean');
  assert.equal(git('rev-parse','origin/main'),binding.baseline);
  if(finalEvidence){
    const proof=JSON.parse(readFileSync(join(rehearsal.output,'observations.json'))).results;
    assert.ok(proof.scenario.finalEvidence);
    if(responseOnly){
      assert.ok(proof.scenario.responseOnly&&proof.responsePreflight.passed);
      const stopped=readFileSync(join(proof.responsePreflight.stopRehearsal,'observations.json'));
      assert.equal(hash(stopped),proof.responsePreflight.stoppedObservationsSha256);
    }else assert.ok(proof.safariDownloadBoundary.osSaveObserved);
    assert.deepEqual(proof.tokenLeakAudit.workerResponses.matches,[]);
    assert.ok(proof.rehearsalCleanup.resources.every(state=>state==='fulfilled'));
  }
  if(label==='s411-share-acceptance-r02'){
    const priorDirectory=join(runtime,'s411-share-acceptance-r01');
    const priorBuffer=readFileSync(join(priorDirectory,'receipt.json'));
    const prior=JSON.parse(priorBuffer);
    const observations=JSON.parse(readFileSync(join(priorDirectory,'observations.json')));
    assert.equal(prior.cleanupPassed,true);
    assert.equal(prior.result,'STOPPED_AND_CLEANED');
    assert.ok(prior.temporaryRootRemoved&&prior.listenerClosed&&prior.databaseStopped&&prior.storageExited);
    assert.deepEqual(prior.closedNativeServices,{authClosed:true,restClosed:true,temporaryLoginClosed:true});
    const used=observations.results.finalBudget.used;
    const stoppedDuringClosedInstallation=prior.error==='SQLSTATE_42501'&&
      prior.applicationSql.at(-1).file==='s411/01-closed-publication-basis.sql'&&
      Object.entries(used).every(([category,value])=>['totalProtectedHttp','independentSqlObservations'].includes(category)||value===0)&&
      prior.storagePolicyCatalog.businessClosed&&prior.storagePolicyCatalog.textPublicOutboxClosed&&prior.db.objects===0;
    assert.ok(stoppedDuringClosedInstallation,'Backup requires a determinate, documented ordinary problem');
    binding.priorReceipt=hash(priorBuffer);
  }
  assert.equal(existsSync(output),false);
  const lock=join(runtime,'formal-run-lock');
  mkdirSync(lock,{mode:0o700});
  try{
    const [{withS49IsolatedStack},{stageFirstPng},{createS49RunControl},{createShareScope},
      {createNativeShareTransport,createNativeShareProbe},{createShareBudget},
      {shareClients},{openShareBrowserSuite},{runShareScenarios}]=await Promise.all([
      import('../s49/isolated-stack.mjs'),import('../s49/stage-first-png.mjs'),import('../s49/run-control.mjs'),
      import('./scope.mjs'),import('./native.mjs'),import('./budget.mjs'),import('./wire.mjs'),import('./browser.mjs'),import('./scenarios.mjs'),
    ]);
    const budget=createShareBudget({targeted,finalEvidence,responseOnly});
    let control,scope,store,stoppedResponseAudit;
    const {evidence,failure}=await withS49IsolatedStack({label,mode:'share',
      countStartupHttp:(layer,route)=>budget.http(layer,route),
      installClosed(stack){
        store=saveStore(stack.output);
        const {save}=store;
        stack.evidence.binding=binding;
        stack.evidence.rehearsal=hash(readFileSync(join(rehearsal.output,'observations.json')));
        scope=createShareScope({stack,budget,inventory,save});
        return scope.install();
      },
      async perform(stack){
        const {readOnly,sql,cleanupTasks,signal}=stack;
        const {save,report,recordCapture}=store;
        control=createS49RunControl({readOnly,sql,countObservation:()=>budget.take('independentSqlObservations')});
        const native=createNativeShareTransport({stack,budget,scope,save});
        const responseAudit=targeted||finalEvidence?createShareResponseAudit({recordCapture:responseOnly?recordCapture:undefined}):undefined;
        const networkAudit=finalEvidence?responseAudit:undefined;
        const bearerSecrets=new Set();
        const recordToken=token=>{bearerSecrets.add(token);responseAudit?.registerToken(token);responseAudit?.assertNoMatch();};
        if(finalEvidence)stoppedResponseAudit={audit:responseAudit,bearerSecrets};
        const stage=await stageFirstPng({stack,budget,control,saveEvidence:save,privateText:true,runPng:false,
          workerOptions:{share:native.workerShare,responseAudit},networkAudit});
        const transport=await native.bind(stage);
        const probe=createNativeShareProbe({stack,stage,budget,scope,transport,save,workerLog});
        const agent=new Agent({keepAlive:true,maxSockets:2});
        cleanupTasks.push(()=>agent.destroy());
        const headers={alice:stage.ownerHeaders,bob:stage.bobHeaders,anonymous:{}};
        const http=shareClients({origin:stage.usersWorker.origin,recipientOrigin:stage.usersWorker.shareOrigin,
          headersFor:actor=>headers[actor],agent});
        const browser=await openShareBrowserSuite({origin:stage.usersWorker.origin,recipientOrigin:stage.usersWorker.shareOrigin,
          chromeOwner:stage.aliceBrowser,root:stack.root,output:stack.output,screenshots:join(stack.output,'screenshots'),
          cleanupTasks,signal,save,commands:transport.commands,safariDownloadDirectory,finalEvidence:finalEvidence&&!responseOnly,
          networkAudit,recordToken,accountSwitch:{
            scope:headers.alice['x-workspace-draft-scope'],bob:stage.accounts.bob,permit:kind=>stage.auth.permitShareAccountSwitch(kind),
          }});
        let scenarios;
        try{
          await runShareScenarios({http,probe,browser,save,guard:intents=>{scenarios=intents;},targeted,finalEvidence,responseOnly,signal,responseAudit,bearerSecrets,
            finishBrowsers:()=>Promise.all([stage.aliceBrowser.close(),stage.bobBrowser.close()])});
          assert.equal(scenarios.size,0);
          if(finalEvidence&&!responseOnly){
            assert.equal(report.results.safariDownloadBoundary?.osSaveObserved,true);
            assert.deepEqual(readdirSync(safariDownloadDirectory),[],'Safari test download remains');
          }
          if(!responseOnly&&report.results.safariDownloadBoundary?.osSaveObserved!==true)
            save('limitedSafariEvidence','Actual native HTTPS PDF and the download Blob were verified. The OS save was not exercised.');
          return 'LOCAL_SHARE_PASS_PENDING_CLEANUP';
        }catch(error){
          budget.reconcile();
          const reconciliation=[];
          const pending=new Map(scenarios);
          for(const row of transport.originals.values()){
            if(!['dispatched','response-withheld','possibly-committed'].includes(row.state))continue;
            const name=stage.qualification.owners[0].uid===row.uid?'alice':'bob';
            if(!pending.has(row.key))pending.set(row.key,{actor:name,key:row.key,fingerprint:row.fingerprint});
          }
          for(const {actor,key,fingerprint} of pending.values()){
            let result={actor,key,status:'UNKNOWN'};
            try{
              const db=await probe.share(actor,key);
              const reply=await http.receipt(actor,{key,fingerprint});
              const receipt=reply.status===200?reply.json():null;
              if(db?.fingerprint===fingerprint&&receipt?.state==='committed'&&receipt.share.shareId===db.shareId)
                result={actor,key,status:'COMMITTED_ORIGINAL_KEY'};
              else if(db?.action==='abandon'&&receipt?.state==='abandoned')result={actor,key,status:'ABANDONED'};
            }catch{/* A transport or observation failure preserves UNKNOWN. */}
            reconciliation.push(result);
          }
          const assets=await stage.writeJournal.reconcile(error);
          save('stopped',{failure:diagnostics(error),reconciliation,assets:assets.state});
          stack.evidence.backupPermitted=false;
          throw error;
        }
      },
      async verifyBeforeDatabaseStop(stack){
        budget.close();
        try{
          if(scope)stack.evidence.shareRevoked=scope.verifyClosed();
          if(control)stack.evidence.revoked=control.observeRevoked();
        }finally{
          store?.save('finalBudget',budget.snapshot());
          // The stack stops the gateway and browsers before this callback.
          // Salvage only the responses already captured, without new network or SQL work.
          if(stoppedResponseAudit&&store.report.results.scenario?.pass!==true){
            const {audit,bearerSecrets}=stoppedResponseAudit;
            try{
              const partial=await audit.scanAfterStop(bearerSecrets);
              if(partial)store.save('stoppedResponseAudit',partial);
            }catch(error){
              store.save('stoppedResponseAudit',{completed:false,failure:diagnostics(error)});
            }
          }
        }
      },
    });
    console.log(JSON.stringify({label,result:evidence.result,cleanup:evidence.cleanupPassed,
      ...(failure?{failure:diagnostics(failure)}:{})}));
    if(failure||!evidence.cleanupPassed)process.exitCode=1;
  }finally{rmdirSync(resolve(lock));}
}
