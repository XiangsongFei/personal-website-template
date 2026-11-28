import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {bindPrivateFiles} from './bind-private-files.mjs';
import {openS49Browser} from './browser.mjs';
import {createS49Budget} from './budget.mjs';
import {browserFileAuth,firstPngAcceptance} from './first-png.mjs';
import {prepareGrantBootstrap} from './grant-bootstrap.mjs';
import {nativeQualification} from './native-qualification.mjs';
import {createS49AuthWire,createS49BootstrapRpc} from './native-wire.mjs';
import {createS49RunControl} from './run-control.mjs';
import {openS49UsersWorker} from './users-worker.mjs';
import {createWriteJournal} from './write-journal.mjs';

// First priority in the single acceptance window. This stage is shared by the
// eventual approved entry and is never dispatched by the closed probes.
export async function stageFirstPng({stack,budget=createS49Budget(),control,saveEvidence}){
  const {root,output,authOrigin,adminToken,jwks,socketPath,sql,readOnly,cleanupTasks,signal}=stack;
  const resolvedControl=control??createS49RunControl({sql,readOnly,countObservation:()=>budget.take('independentSqlObservations')});
  const usernameSecrets=createS49AuthWire({origin:authOrigin,adminToken,budget});
  cleanupTasks.push(()=>usernameSecrets.clear());
  const bridge=prepareGrantBootstrap(sql);
  let bridgeState;
  // Register the restore before the first SQL mutation. All cleanup tasks run
  // even when a prior observer or transport fails.
  cleanupTasks.push(()=>{
    if(bridgeState==='patched'){
      sql(bridge.closeOperations);
      bridgeState='retained';
    }
    if(bridgeState==='retained'){
      sql(bridge.restoreIdentity);
      bridgeState='restored';
    }
  });
  cleanupTasks.push(()=>{
    budget.close();
    resolvedControl.revoke();
    saveEvidence('budget',budget.snapshot());
  });
  signal.throwIfAborted();
  sql(bridge.install);
  bridgeState='patched';
  saveEvidence('bucket',resolvedControl.prepareBucket());
  const accounts=await usernameSecrets.createAccounts();
  const browserEvidence=join(output,'screenshots');
  mkdirSync(browserEvidence,{mode:0o700});
  const wire=[],dispatch=[];
  const usersWorker=await openS49UsersWorker({root,auth:usernameSecrets,budget,
    recordHttp:entry=>wire.push(entry),recordDispatched:entry=>dispatch.push(entry)});
  cleanupTasks.push(async()=>{
    assert.equal(await usersWorker.close(),true);
    saveEvidence('workerListenerClosed',true);
  });
  cleanupTasks.push(()=>{
    saveEvidence('workerHttp',wire);
    saveEvidence('originalDispatches',dispatch);
  });

  const aliceBrowser=await openS49Browser({kind:'chrome',origin:usersWorker.origin,evidence:browserEvidence});
  cleanupTasks.push(()=>aliceBrowser.close());
  const bobBrowser=await openS49Browser({kind:'chrome',origin:usersWorker.origin});
  cleanupTasks.push(()=>bobBrowser.close());
  await aliceBrowser.login(accounts.alice);
  await bobBrowser.login(accounts.bob);
  const workerToken=await usernameSecrets.workerLogin(accounts.worker);
  const ownerTokens=[usernameSecrets.ownerToken(accounts.alice.email),usernameSecrets.ownerToken(accounts.bob.email)];
  const qualificationHttp=[];
  const rpc=createS49BootstrapRpc({socketPath,budget,observed:entry=>qualificationHttp.push(entry)});
  cleanupTasks.push(()=>saveEvidence('qualificationHttp',qualificationHttp));
  const qualifier=nativeQualification({jwk:jwks.keys[0],readUser:token=>usernameSecrets.readUser(token),sql,rpc,
    admitGrant:()=>budget.take('shortGrants'),admitGeneration:()=>budget.take('generations')});
  cleanupTasks.push(()=>qualifier.closeRegistrar());
  const runId=randomUUID();
  const qualification=await qualifier.issue({ownerTokens,workerToken,runId});
  qualifier.closeRegistrar();
  sql(bridge.closeOperations);
  bridgeState='retained';
  const nativeHttp=[];
  cleanupTasks.push(()=>saveEvidence('storageHttp',nativeHttp));
  const first=firstPngAcceptance({origin:usersWorker.origin,readOnly,budget,saveEvidence,workerUid:qualification.worker.uid});
  const [alice]=qualification.owners;
  const ownerHeaders=await browserFileAuth(usersWorker.origin,aliceBrowser);
  const bobHeaders=await browserFileAuth(usersWorker.origin,bobBrowser);
  first.setOwner(alice,ownerHeaders);
  const writeJournal=createWriteJournal({origin:usersWorker.origin,budget,readOnly,saveEvidence});
  writeJournal.setCredentials(actor=>{
    const index=qualification.owners.findIndex(owner=>['siteId','uid','sid','grantId'].every(key=>owner[key]===actor[key]));
    return [ownerHeaders,bobHeaders][index];
  });
  const nativePlans=[];
  bindPrivateFiles({stack,budget,usersWorker,auth:usernameSecrets,qualification,workerToken,observeWrite:writeJournal.observeWrite,
    async beforeNativeCreate(data){
      const {actor,asset,lease}=data;
      nativePlans.push({request:asset.requestId,asset:asset.id,site:actor.siteId,owner:actor.uid,ownerSession:actor.sid,
        grant:actor.grantId,permit:asset.permitId,claim:asset.claimKey,authorizeVerify:asset.authorizeVerifyKey,
        sha256:asset.sha256,bytes:asset.size,object:lease.objectKey,trace:lease.traceId});
      saveEvidence('nativeOriginalsBeforeCreate',nativePlans);
      await first.beforeCreate(data);
    },recordNativeHttp:entry=>nativeHttp.push(entry)});
  signal.throwIfAborted();
  const scope=resolvedControl.open({runId,...qualification});
  budget.open(scope.deadline);
  saveEvidence('qualification',{runId,scope,owners:qualification.owners,worker:qualification.worker,
    chrome:aliceBrowser.native.info});
  writeJournal.beginCase();
  try{
    const png=await first.run(aliceBrowser);
    return {png,ownerHeaders,bobHeaders,aliceBrowser,bobBrowser,usersWorker,qualification,first,ownerTokens,runId,budget,rpc,writeJournal};
  }catch(error){
    budget.reconcile();
    await writeJournal.reconcile(error);
    throw error;
  }
}
