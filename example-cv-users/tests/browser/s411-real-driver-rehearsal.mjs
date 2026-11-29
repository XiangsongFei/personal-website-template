import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {preparePublication} from '../../lib/publication/transaction.ts';
import {previewBuildSHA} from '../../scripts/s48/binding.mjs';
import {freeLocalPort,startS49Child,stopS49Child} from '../../scripts/s49/native-services.mjs';
import {openS49UsersWorker} from '../../scripts/s49/users-worker.mjs';
import {publicationBudget} from '../../scripts/s411/budget.mjs';
import {bindPublicationRpc} from '../../scripts/s411/native-rpc.mjs';
import {openPublicationIngress} from '../../scripts/s411/public-ingress.mjs';
import {runPublication,publicationClient} from '../../scripts/s411/run-publication.mjs';
import {TEST_KEY,TEST_PASSWORD} from '../auth-fixture.mjs';
import {publicationNativeObservations} from '../fixtures/publication-native-observations.mjs';
import {publicationFixture} from '../fixtures/publication-rpc.mjs';

const stageDir=resolve(process.argv[2]);
const failObserver=process.argv.includes('--fail-lock-observer');
mkdirSync(stageDir,{mode:0o700});
assert.equal(realpathSync(stageDir),stageDir);
const root=mkdtempSync(join(realpathSync(tmpdir()),'ecv-s411-rehearsal-'));
const meter=publicationBudget();
const witness={stage:'startup',upstream:[],realWrites:0,synthetic:true,cases:[]};
const logins=new Map(),actors=[];
let inflightAliceSubmits=0;
const report=()=>writeFileSync(join(stageDir,'progress.json'),JSON.stringify(witness,null,2)+'\n',{mode:0o600});
const phase=name=>{witness.stage=name;report();console.log('REHEARSAL',name);};
const mark=(name,data)=>{witness.cases.push({name,data});report();};
const charge=(allocation,stage=witness.stage)=>{
  meter.charge(stage,witness.currentBrowser&&allocation.http?{...allocation,browser:allocation.http}:allocation);
  witness.counts=meter.evidence().counts;
};

let browserWorker,publicIngress,fixture,binding,observations;
let origin;
try{
  browserWorker=await openS49UsersWorker({root,auth:{publishableKey:TEST_KEY},
    budget:{http(){}},recordHttp(){},recordDispatched(){},
    makeRuntime(options){
      origin=options.bindings.USERS_APP_ORIGIN;
      let mf;
      const ready=publicationFixture({origin,combined:true,assetAccess:false,fresh:true,
        onLogin:(email,session)=>logins.set(email,session),
        onRequest(kind){
          if(kind==='nativeSave')charge({nativeSave:1});
          else if(kind==='nativeMutation')charge({nativeMutation:1});
          else if(kind==='nativeLookup')charge({lookup:1});
          else charge({http:1});
        },
        adaptPublication(wire){
          binding=bindPublicationRpc({
            actorForToken:token=>actors.find(actor=>actor.token===token),
            async privateRpc(args,token){
              if(failObserver&&args.view_key==='submit'&&args.target===actors[0]?.site){
                inflightAliceSubmits++;
                await wait(500);
              }
              const response=await wire.owner(new Request('https://users.publication.example.invalid/rpc/s411_owner_publication',{
                method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(args),
              }));
              return {status:response.status,value:await response.json(),reusedSocket:true};
            },
            async anonymousRpc(args){
              const response=await wire.publicSnapshot(new Request('https://users.public-projection.example.invalid/rpc/s411_public_snapshot',{
                method:'POST',body:JSON.stringify(args),
              }));
              return {status:response.status,value:await response.json()};
            },
            independentReceipt({site,digest},receipt){
              charge({sql:1},'reconcile');
              const found=observations.observeSite(site).receipts.find(row=>row.digest===digest);
              assert.deepEqual(found.result,receipt);
              return true;
            },
            record(entry){witness.upstream.push(entry);report();},
          });
          return binding;
        },
      }).then(async configured=>{
        fixture=configured;
        mf=fixture.miniflare;
        return mf.ready;
      });
      return {ready,async dispose(){await mf?.dispose();},dispatchFetch(target,init){return workerFetch(target,init);}};
    }});
  function workerFetch(target,init={}){
    const path=new URL(target).pathname;
    const post=init.method==='POST';
    charge({http:1,...(post&&path==='/api/sites/publication'?{ownerMutation:1}:{}),
      ...(post&&path==='/api/sites/publication/receipt'?{lookup:1}:{}),
      ...(post&&['/api/sites/introduction','/api/sites/resume-text/save'].includes(path)?{save:1}:{})});
    return fixture.miniflare.dispatchFetch(target,init);
  }
  for(const [name,site,letter] of [['a',fixture.siteA,'a'],['b',fixture.siteB,'b']]){
    const email='user-'+letter+'@example.invalid';
    charge({login:1});
    const reply=await workerFetch(origin+'/api/account/login',{method:'POST',
      headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email,password:TEST_PASSWORD})});
    assert.equal(reply.status,200);
    const {user,access_token:token}=logins.get(email);
    const sid=JSON.parse(Buffer.from(token.split('.')[1],'base64url')).session_id;
    const cookie=reply.headers.getSetCookie().find(value=>value.startsWith('__Host-ecv-users-session'));
    const [pair]=cookie.split(';',1);
    const cut=pair.indexOf('='),cookies=[{name:pair.slice(0,cut),value:pair.slice(cut+1),
      domain:'localhost',path:'/',secure:true,httpOnly:true,sameSite:'Lax'}];
    const page=await workerFetch(origin+'/dashboard/editor',{method:'HEAD',headers:{Cookie:pair}});
    const scope=page.headers.get(workspaceScopeHeader);
    assert.ok(scope);
    actors.push({name,site,uid:user.id,token,sid,scope,cookies,grant:crypto.randomUUID()});
  }
  observations=publicationNativeObservations(fixture,actors);
  publicIngress=await openPublicationIngress({root,dispatch:(...args)=>fixture.miniflare.dispatchFetch(...args),
    take:()=>charge({http:1,publicRead:1}),record:entry=>{(witness.publicHttp??=[]).push(entry);}});
  const result=runPublication({a:actors[0],b:actors[1],origin,root,stageDir,witness,phase,mark,report,
    sql:observations.sql,obs:query=>{charge({sql:1});return observations.obs(query);},
    checkDenial(role,query){
      charge({sql:1});
      assert.equal(role,'ecv_s3_internal_api_login');
      assert.match(query,/SET ROLE authenticated; SELECT .*s411_snapshot_text/);
    },
    publicIngress,transport:binding,workerFetch,charge,availablePort:freeLocalPort,
    bindHistoricalFiles:observations.bindHistoricalFiles,
    async publicationRollback(actor,command){
      charge({http:1,nativeMutation:1});
      const attempt=await preparePublication({siteId:actor.site,uid:actor.uid,sid:actor.sid},command);
      return {status:200,rolledBack:true,digest:attempt.digest,value:{receipt:{
        site_id:actor.site,digest:attempt.digest,requestId:command.requestId,pointer:{
          revision:command.publicationRevision+1,snapshotId:null,
        },
      }}};
    },
    async holdPublicationSite(){return {async observeWaiters(){
      for(let count=0;count<40;count++){
        if(failObserver&&inflightAliceSubmits===2)throw Error('REHEARSAL_LOCK_OBSERVER_FAILED_AFTER_DISPATCH');
        if(witness.upstream.some(entry=>entry.view==='submit'&&entry.site===actors[0].site&&entry.revision===1))
          return 0;
        if(binding.pending().length)return 0;
        await new Promise(resolve=>setTimeout(resolve,75));
      }
      throw Error('REHEARSAL_COMPETING_REQUEST_NOT_SEEN');
    },async release(){}};},
    start:(bin,args,env)=>startS49Child(bin,args,{cwd:root,env:{PATH:'/usr/bin:/bin',...env},path:join(stageDir,'safaridriver.log')}),
    stop:stopS49Child,freeze(){witness.frozen=true;},gate(open){fixture.controls.publicationClosed=!open;}});
  if(failObserver){
    await assert.rejects(result,{message:'REHEARSAL_LOCK_OBSERVER_FAILED_AFTER_DISPATCH'});
    assert.equal(witness.publicationDispatchesDrained,true);
    assert.ok(witness.reconciliation?.length===1);
    assert.equal(witness.reconciliation[0].state,'confirmed');
  }else{
    await result;
    assert.equal(witness.publicationFlowPassed,true);
  }
  assert.equal(binding.pending().length,0);
  phase('cleanup');
  const send=publicationClient({origin,workerFetch});
  for(const actor of actors)await send(actor,'/api/account/logout',{body:{}});
  const sourceHead=execFileSync('/usr/bin/git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  writeFileSync(join(stageDir,'rehearsal.json'),JSON.stringify({
    kind:failObserver?'S411_FAILURE_DRIVER_OFFLINE':'S411_FULL_DRIVER_OFFLINE',passed:true,synthetic:true,realWrites:0,sourceHead,
    buildSHA256:previewBuildSHA(),browsers:['chrome','safari'],counts:meter.evidence().counts,
  },null,2)+'\n',{mode:0o600,flag:'wx'});
}finally{
  try{await publicIngress?.close();}
  finally{
    try{await browserWorker?.close();}
    finally{rmSync(root,{recursive:true});}
  }
}
