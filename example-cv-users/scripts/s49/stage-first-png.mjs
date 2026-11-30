import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {bindPrivateFiles} from './bind-private-files.mjs';
import {openS49Browser} from './browser.mjs';
import {createS49Budget} from './budget.mjs';
import {browserFileAuth,firstPngAcceptance,localWorkerRequest} from './first-png.mjs';
import {prepareGrantBootstrap} from './grant-bootstrap.mjs';
import {nativeQualification} from './native-qualification.mjs';
import {createS49AuthWire,createS49BootstrapRpc,createS49TextWire} from './native-wire.mjs';
import {preparePrivateTextScope} from './private-text-scope.mjs';
import {createS49RunControl} from './run-control.mjs';
import {openS49UsersWorker} from './users-worker.mjs';
import {createWriteJournal} from './write-journal.mjs';
import {uuid} from '../../lib/business/protocol.mjs';

// First priority in the single acceptance window. This stage is shared by the
// eventual approved entry and is never dispatched by the closed probes.
export async function stageFirstPng({stack,budget=createS49Budget(),control,saveEvidence,runPng=true,prepareProjects,privateText=false,workerOptions,networkAudit}){
  const {root,output,authOrigin,adminToken,jwks,socketPath,sql,readOnly,cleanupTasks,signal}=stack;
  const resolvedControl=control??createS49RunControl({sql,readOnly,countObservation:()=>budget.take('independentSqlObservations')});
  const usernameSecrets=createS49AuthWire({origin:authOrigin,adminToken,budget});
  cleanupTasks.push(()=>usernameSecrets.clear());
  const bridge=prepareGrantBootstrap(sql);
  let bridgeState,textScope;
  // Register the restore before the first SQL mutation. All cleanup tasks run
  // even when a prior observer or transport fails.
  cleanupTasks.push(()=>{
    if(bridgeState==='patched'){
      sql(bridge.closeOperations);
      bridgeState='retained';
    }
    if(bridgeState==='retained'){
      textScope?.restore();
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
  const textHttp=[],textIntents=[];
  const authorizeTextRpc=privateText?createS49TextWire({socketPath,budget,observed:entry=>textHttp.push(entry),
    onWrite({input,canonical}){
      assert.ok([input.siteId,input.requestId].every(uuid)&&Number.isSafeInteger(input.expectedRevision));
      assert.equal(typeof canonical,'string');
      const intent={site:input.siteId,requestId:input.requestId,basis:input.expectedRevision,
        digest:createHash('sha256').update(canonical).digest('hex')};
      textIntents.push(intent);
      saveEvidence('textIntents',textIntents);
      return ({status,value})=>{
        if((status===403&&value.code==='42501')||(status===409&&value.code==='PT409')){
          intent.rejected=true;
          saveEvidence('textIntents',textIntents);
        }
      };
    },
  }):undefined;
  const usersWorker=await openS49UsersWorker({root,auth:usernameSecrets,budget,
    recordHttp:entry=>wire.push(entry),recordDispatched:entry=>dispatch.push(entry),authorizeTextRpc,...workerOptions});
  cleanupTasks.push(async()=>{
    assert.equal(await usersWorker.close(),true);
    saveEvidence('workerListenerClosed',true);
  });
  cleanupTasks.push(()=>{
    saveEvidence('workerHttp',wire);
    saveEvidence('originalDispatches',dispatch);
    if(privateText)saveEvidence('privateTextHttp',textHttp);
  });

  const aliceBrowser=await openS49Browser({kind:'chrome',origin:usersWorker.origin,evidence:browserEvidence,clipboard:stack.mode==='share',networkAudit});
  cleanupTasks.push(()=>aliceBrowser.close());
  const bobBrowser=await openS49Browser({kind:'chrome',origin:usersWorker.origin,networkAudit});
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
  if(privateText){
    textScope=preparePrivateTextScope({sql,evidence:stack.evidence,
      readOnly(query){budget.take('independentSqlObservations');return readOnly(query);}});
    textScope.install();
    saveEvidence('privateTextSchema',await stack.reloadPrivateTextSchema(stack.mode==='share'?27:24));
    const closed=await authorizeTextRpc(new Request('https://users.resume.example.invalid/rpc/get_my_site',{
      method:'POST',headers:{authorization:'Bearer '+ownerTokens[0],'content-type':'application/json'},body:'{}',
    }));
    assert.equal(closed.status,403,'S49_PRIVATE_TEXT_CLOSED_SCHEMA');
    assert.equal((await closed.json()).code,'42501','S49_PRIVATE_TEXT_CLOSED_SCHEMA_STATE');
  }
  const nativeHttp=[];
  cleanupTasks.push(()=>saveEvidence('storageHttp',nativeHttp));
  const nativeWitness=[];
  const first=firstPngAcceptance({origin:usersWorker.origin,readOnly,budget,saveEvidence,
    workerUid:qualification.worker.uid,nativeWitness});
  const [alice]=qualification.owners;
  const ownerHeaders=await browserFileAuth(usersWorker.origin,aliceBrowser);
  const bobHeaders=await browserFileAuth(usersWorker.origin,bobBrowser);
  first.setOwner(alice,ownerHeaders);
  const writeJournal=createWriteJournal({origin:usersWorker.origin,budget,readOnly,saveEvidence});
  writeJournal.setCredentials(actor=>{
    const index=qualification.owners.findIndex(owner=>['siteId','uid','sid','grantId'].every(key=>owner[key]===actor[key]));
    return [ownerHeaders,bobHeaders][index];
  });
  const nativePlans=[],ownerRpc=[];
  cleanupTasks.push(()=>{
    saveEvidence('nativeOwnerRpc',ownerRpc);
    saveEvidence('nativeWitness',nativeWitness);
  });
  bindPrivateFiles({stack,budget,usersWorker,auth:usernameSecrets,qualification,workerToken,observeWrite:writeJournal.observeWrite,
    batchedReads:privateText,
    observeOwnerRpc:entry=>ownerRpc.push(entry),observeNativeWitness:entry=>nativeWitness.push(entry),
    async beforeNativeCreate(data){
      const {actor,asset,lease}=data;
      nativePlans.push({request:asset.requestId,asset:asset.id,site:actor.siteId,owner:actor.uid,ownerSession:actor.sid,
        grant:actor.grantId,permit:asset.permitId,claim:asset.claimKey,authorizeVerify:asset.authorizeVerifyKey,
        sha256:asset.sha256,bytes:asset.size,object:lease.objectKey,trace:lease.traceId});
      saveEvidence('nativeOriginalsBeforeCreate',nativePlans);
      if(runPng)await first.beforeCreate(data);
    },recordNativeHttp:entry=>nativeHttp.push(entry)});
  signal.throwIfAborted();
  const projects=prepareProjects?.(sql,qualification.owners);
  const scope=resolvedControl.open({runId,...qualification,privateText});
  budget.open(scope.deadline);
  saveEvidence('qualification',{runId,scope,owners:qualification.owners,worker:qualification.worker,
    chrome:aliceBrowser.native.info});
  if(projects)saveEvidence('projectFixtures',projects);
  const stage={png:null,ownerHeaders,bobHeaders,aliceBrowser,bobBrowser,usersWorker,qualification,first,ownerTokens,workerToken,runId,auth:usernameSecrets,accounts,
    budget,rpc,writeJournal,projects,textIntents,authorizeTextRpc};
  if(privateText)return stage;
  const readDirectory=async headers=>{
    const response=await localWorkerRequest(usersWorker.origin,'/api/files',{headers});
    const value=JSON.parse(response.body.toString('utf8'));
    return {status:response.status,code:value.code??null,siteId:value.siteId??null,
      fileCount:Array.isArray(value.files)?value.files.length:null,noStore:/\bno-store\b/.test(response.headers['cache-control']??'')};
  };
  const directory={pass:false};
  directory.alice=await readDirectory(ownerHeaders);
  saveEvidence('ownerDirectory',directory);
  assert.equal(directory.alice.status,200,'S49_OWNER_DIRECTORY_HTTP');
  assert.equal(directory.alice.siteId,alice.siteId,'S49_OWNER_DIRECTORY_SITE');
  assert.equal(directory.alice.fileCount,0,'S49_OWNER_DIRECTORY_INITIAL_CONTENT');
  directory.bob=await readDirectory(bobHeaders);
  directory.anonymous=await readDirectory();
  directory.wrongScope=await readDirectory({...bobHeaders,'x-workspace-draft-scope':ownerHeaders['x-workspace-draft-scope']});
  saveEvidence('ownerDirectory',directory);
  assert.equal(directory.bob.status,200,'S49_BOB_DIRECTORY_HTTP');
  assert.equal(directory.bob.siteId,qualification.owners[1].siteId,'S49_BOB_DIRECTORY_SITE');
  assert.notEqual(directory.bob.siteId,directory.alice.siteId,'S49_DIRECTORY_SITE_ISOLATION');
  assert.equal(directory.bob.fileCount,0,'S49_BOB_DIRECTORY_INITIAL_CONTENT');
  assert.deepEqual([directory.anonymous.status,directory.wrongScope.status],[401,409],'S49_DIRECTORY_ACCESS_BOUNDARY');
  assert.ok(Object.values(directory).filter(value=>typeof value==='object').every(value=>value.noStore),'S49_DIRECTORY_CACHE');
  await first.openDirectory(aliceBrowser);
  await aliceBrowser.screenshot('real-owner-directory');
  directory.pass=true;
  saveEvidence('ownerDirectory',directory);
  writeJournal.beginCase();
  try{
    stage.png=runPng?await first.run(aliceBrowser):null;
    return stage;
  }catch(error){
    budget.reconcile();
    await writeJournal.reconcile(error);
    throw error;
  }
}
