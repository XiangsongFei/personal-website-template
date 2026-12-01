import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {dirname,join} from 'node:path';
import {app,checkedFile,inspect,sha256} from '../j1-a/inputs.mjs';
import {portClosed} from '../j1-a/target.mjs';
import {closeTransport,issuer,project} from '../j1-a/sql.mjs';
import {nativeDriver} from '../j1-b/native.mjs';
import {closedTransport} from '../j3-j4/closed-transport.mjs';
import {loadInstallPlan} from '../j2/install-plan.mjs';
import {verifyApproval} from '../shared/joint-local-candidate.mjs';
import {runtime} from '../../tests/runtime.mjs';
import {validateResult,uuid} from '../../lib/business/protocol.mjs';
import {introductionPath,workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {resumeTextPath,textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';
import {verifyJ3Concurrency} from './concurrency.mjs';
import {verifyJ3Closure} from './program.mjs';
import {observeJ3Receipts,verifyJ3Receipts} from './observe-receipts.mjs';
import {clearTextSessions,closeTextWindow,exposeTextTransport,observeClosedText,openTextWindow,j3TargetFence,revokeJ3Subjects,textRpcSignatures} from './text-window.mjs';

const kindCounters={auth:'auth',readiness:'auth',binding:'binding',rpc:'rpc',sql:'sql',
  grant:'grants',password:'logins',write:'nativeWrites',originalKey:'keyReads'};
const owners=['alice','bob'];
const scope='J3-OWNER-TEXT-AND-PRIVATE-PREVIEW';
const approvalRun=/^j3-[a-f0-9]{16}$/;
const originFor=port=>'https://localhost:'+port;
const freezeCode=error=>error?.status==='UNKNOWN'?'UNKNOWN':'STOP';

function chargeNative(charge,kinds){
  const counts={};
  for(const name of kinds){
    const key=kindCounters[name];
    assert.ok(key,'J3_NATIVE_UNCOUNTED_HOP');
    counts[key]=(counts[key]??0)+1;
  }
  charge(counts);
}

// Validate a private, later approval before constructing any native target.
// No CLI invokes this driver while the candidate is in inspect-only state.
export function verifyJ3NativeApproval(binding,approval,keys){
  assert.equal(binding.profile,'J3','J3_NATIVE_PROFILE');
  assert.equal(binding.scope,scope,'J3_NATIVE_SCOPE');
  assert.match(binding.run,approvalRun,'J3_NATIVE_TARGET');
  verifyApproval(approval,{scope,bindingSHA:sha256(JSON.stringify(binding)),
    authorization:'APPROVED_TO_START_ONE_LOCAL_REAL_J3'},approvalRun,['siteKeys']);
  assert.equal(approval.run,binding.run,'J3_NATIVE_APPROVAL_RUN');
  assert.deepEqual(keys,approval.siteKeys,'J3_NATIVE_SITE_KEYS');
  assert.deepEqual(keys,binding.authority.qualification.setupSiteKeys,'J3_NATIVE_BOUND_SITE_KEYS');
  assert.deepEqual(Object.keys(keys).sort(),owners);
  assert.ok(Object.values(keys).every(uuid)&&new Set(Object.values(keys)).size===2,'J3_NATIVE_SITE_KEYS');
}

export function createJ3NativeDriver({binding,approval,config,siteKeys,mark=()=>{},interrupted=()=>false}){
  verifyJ3NativeApproval(binding,approval,siteKeys);
  const workerRoot=join(app,'.runtime/s3-s4-joint/J3',binding.run+'-bound-build','dist');
  assert.equal(binding.worker.directory,workerRoot,'J3_NATIVE_WORKER_ROOT');
  const inputs=inspect(config,{workerDirectory:workerRoot});
  assert.equal(inputs.binding.head,binding.sourceHead,'J3_NATIVE_HEAD');
  assert.equal(inputs.binding.worker.sha256,binding.worker.sha256,'J3_NATIVE_WORKER');
  assert.deepEqual(inputs.binding.workerRuntime,binding.workerRuntime,'J3_NATIVE_WORKER_RUNTIME');
  assert.deepEqual(inputs.binding.tools,binding.tools,'J3_NATIVE_TOOLS');
  assert.deepEqual(inputs.workerFiles,binding.workerFiles,'J3_NATIVE_WORKER_FILES');
  assert.equal(inputs.binding.lockfile,binding.lockfile,'J3_NATIVE_LOCKFILE');
  for(const [path,digest] of Object.entries(binding.sourcePins)){
    assert.ok(path.split('/').every(segment=>segment&&segment!=='.'&&segment!=='..'),'J3_NATIVE_SOURCE_PATH');
    checkedFile(join(app,path),digest);
  }
  assert.equal(dirname(binding.worker.log),dirname(workerRoot),'J3_NATIVE_BUILD_LOG');
  checkedFile(binding.worker.log,binding.worker.logSHA256);
  const plan=loadInstallPlan(config);
  const subset=plan.manifest.entries.slice(0,12);
  assert.equal(plan.sha256,binding.sql.installationPlan,'J3_NATIVE_PLAN');
  assert.equal(sha256(JSON.stringify(subset)),binding.sql.selectedSql,'J3_NATIVE_SELECTED_PLAN');
  assert.deepEqual(subset,binding.sql.entries,'J3_NATIVE_SELECTED_SQL');
  const target=binding.targets.source;
  const bridge=closedTransport(inputs.sql.entries,binding.run,target.unixSocketDirectory);
  const native=nativeDriver({run:binding.run,inputs,interrupted,
    textProfile:{binding,bridge,signatures:textRpcSignatures,fence:j3TargetFence},
    persistTarget:value=>mark({target:value}),persistReconciliation:value=>mark({siteSettlement:value})});
  const origin=originFor(target.ports.worker);
  const publishable='sb_publishable_'+randomBytes(24).toString('hex');
  let activeHop,activeCharge,activeLogin,worker,inFlight=0,installationComplete=false,stopAllowed=false;
  const bootstrapWrites=[];
  let persistedKeys;
  const created={};
  function hop(charge){return (...kinds)=>chargeNative(charge,kinds);}
  const authorization=()=>{
    assert.equal(typeof activeHop,'function','J3_NATIVE_WORKER_OUTSIDE_DISPATCH');
    return activeHop;
  };
  const dispatch=async(charge,path,{body,actor,method=body?'POST':'GET',logins=false,workerWrites=false,keyReads=false}={})=>{
    assert.ok(!inFlight||(activeCharge===charge&&!activeLogin&&!logins),'J3_NATIVE_CONCURRENT_TRANSPORT');
    assert.ok(path.startsWith('/')&&!path.startsWith('//'),'J3_NATIVE_WORKER_ROUTE');
    charge({worker:1,...(workerWrites?{workerWrites:1}:{}),...(keyReads?{keyReads:1}:{})});
    if(inFlight===0){
      activeCharge=charge;
      activeHop=hop(charge);
      activeLogin=logins||undefined;
    }
    inFlight++;
    try{
      return await worker.dispatchFetch(origin+path,{method,redirect:'manual',headers:{
        ...(actor?{Cookie:actor.cookie,[workspaceScopeHeader]:actor.scope}:{}),
        ...(body?{'Content-Type':'application/json',Origin:origin}:{}),
      },...(body?{body:JSON.stringify(body)}:{})});
    }finally{
      if(--inFlight===0){
        activeHop=undefined;
        activeCharge=undefined;
        activeLogin=undefined;
      }
    }
  };
  async function signIn(charge,actor){
    const response=await dispatch(charge,'/api/account/login',{
      body:native.text.identitySlot(actor),logins:actor,
    });
    assert.equal(response.status,200,'J3_NATIVE_WORKER_LOGIN');
    const cookies=response.headers.getSetCookie()
      .filter(value=>value.startsWith('__Host-ecv-users-session=')||/^__Host-ecv-users-session[.][0-9]+=/.test(value));
    assert.ok(cookies.length&&cookies.every(value=>/;\s*Secure(?:;|$)/i.test(value)&&/;\s*HttpOnly(?:;|$)/i.test(value)),
      'J3_NATIVE_WORKER_COOKIE');
    const cookie=cookies.map(value=>value.split(';',1)[0]).join('; ');
    const metadata=native.text.session(actor);
    const page=await dispatch(charge,'/dashboard/editor',{method:'HEAD',actor:{cookie,scope:''}});
    assert.equal(page.status,200,'J3_NATIVE_EDITOR_ENTRY');
    const workspace=page.headers.get(workspaceScopeHeader);
    assert.match(workspace,/^[a-f0-9]{64}$/,'J3_NATIVE_EDITOR_SCOPE');
    return {...metadata,cookie,scope:workspace};
  }
  const observeReceipts=(charge,metadata)=>JSON.parse(native.text.query(hop(charge),
    observeJ3Receipts(native.text.target(),metadata)));
  const textRequest=async(charge,route,actor,path,body)=>{
    const allowed=path===introductionPath||path.startsWith(resumeTextPath+'/');
    assert.equal(allowed,true,'J3_NATIVE_TEXT_SCOPE');
    const response=await dispatch(charge,path,{actor,body,workerWrites:route==='introductionSave'||route==='textSave',
      keyReads:route==='originalTextRead'});
    assert.match(response.headers.get('cache-control'),/\bno-store\b/,'J3_NATIVE_TEXT_CACHE');
    return {status:response.status,value:await response.json()};
  };
  return {
    async installClosed(charge){
      assert.ok(await portClosed(target.ports.worker),'J3_NATIVE_WORKER_PORT_IN_USE');
      await native.start(hop(charge));
      worker=runtime({port:target.ports.worker,https:true,
        bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:project,USERS_SUPABASE_URL:new URL(issuer).origin,
          USERS_PUBLISHABLE_KEY:publishable,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
          USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic'},
        serviceBindings:{USERS_INTRODUCTION_RPC:request=>native.text.textHop(authorization(),request),
          USERS_RESUME_TEXT_RPC:request=>native.text.textHop(authorization(),request)},
        outboundService:request=>native.text.authHop(authorization(),request,publishable,activeLogin),
      },workerRoot);
      const address=await worker.ready;
      assert.equal(address.hostname,'127.0.0.1','J3_NATIVE_WORKER_HOST');
      assert.equal(address.port,String(target.ports.worker),'J3_NATIVE_WORKER_PORT');
      return true;
    },
    async bootstrapOwners(charge){
      const members=[];
      for(const actor of owners){
        await native.createAccount(hop(charge),actor);
        members.push({label:actor,...await signIn(charge,actor)});
      }
      charge({generations:1});
      await native.openIsolatedGate(hop(charge));
      for(const member of members){
        charge({nativeWrites:1});
        const grant=await native.grant(hop(charge),member.label,'issue');
        assert.ok(grant.status==='active'&&uuid(grant.grant_id)&&uuid(grant.proofId),'J3_NATIVE_GRANT');
        Object.assign(member,{grant:grant.grant_id,proof:grant.proofId,grantDeadline:Date.parse(grant.expires_at)});
        const input={schema_version:1,request_id:siteKeys[member.label],slug:binding.run+'-'+member.label,default_locale:'en'};
        const entry={actor:member.label,input,reply:'UNKNOWN'};
        mark({siteWrite:{actor:entry.actor,requestId:input.request_id,outcome:entry.reply}});
        bootstrapWrites.push(entry);
        try{
          charge({nativeWrites:1});
          const result=await native.rpc(hop(charge),member.label,'create_site',{input},{});
          assert.equal(result.status,200,'J3_NATIVE_CREATE');
          created[member.label]=validateResult(result.body,input);
          Object.assign(entry,{reply:'PERSISTED'});
          Object.assign(member,{site:created[member.label].site_id});
          mark({siteWrite:{actor:entry.actor,requestId:input.request_id,outcome:entry.reply}});
        }catch{
          throw Object.assign(Error('J3_NATIVE_CREATE_UNCONFIRMED'),{status:'UNKNOWN'});
        }
      }
      assert.equal(await native.observeOwnerMirrors(hop(charge),created),true);
      assert.equal(await native.observeCreateAtomicity(hop(charge),created),true);
      const originalHop=(...hops)=>{if(hops.includes('sql'))charge({keyReads:1});return hop(charge)(...hops);};
      assert.equal(await native.reconcileOriginalKeys(originalHop,bootstrapWrites,created),true);
      bootstrapWrites.length=0;
      await native.text.closeBootstrap(hop(charge));
      return members;
    },
    async exposeAndVerifyClosed(charge,members){
      for(const item of plan.entries.slice(7,12)){
        assert.equal(sha256(item.sql),item.sha256,'J3_NATIVE_SQL_CHANGED');
        native.text.query(hop(charge),item.sql,item.role);
      }
      installationComplete=true;
      native.text.query(hop(charge),closeTransport);
      native.text.query(hop(charge),exposeTextTransport(native.text.target()));
      await native.text.connectText(hop(charge));
      for(const member of members){
        const response=await dispatch(charge,resumeTextPath+'/profile',{actor:member});
        const body=await response.json();
        assert.ok([403,503].includes(response.status)&&['BUSINESS_DENIED','BUSINESS_UNAVAILABLE'].includes(body.code),
          'J3_NATIVE_CLOSED_WORKER');
      }
      return true;
    },
    openText(charge,members){
      const expiresAt=Math.min(Date.now()+18*60_000,native.text.generationDeadline(),...members.flatMap(member=>[member.expiresAt,member.grantDeadline]));
      const seconds=Math.floor(expiresAt/1000)-3;
      native.text.query(hop(charge),openTextWindow(native.text.target(),{owners:members,
        generation:'native-'+binding.run,deadlineEpochSeconds:seconds}));
      return {qualified:true,expiresAt:seconds*1000};
    },
    textRequest,
    confirmOriginalKey(charge,receipt){
      return verifyJ3Receipts([receipt],observeReceipts(charge,[receipt]));
    },
    verifyPersisted(charge,{confirmed}){
      const confirmedAll=verifyJ3Receipts(confirmed,observeReceipts(charge,confirmed));
      if(confirmedAll)persistedKeys=confirmed;
      return confirmedAll;
    },
    verifyConcurrency(charge,members,freeze,record){
      return verifyJ3Concurrency({actor:members[0],freeze,record,
        transport:(...args)=>textRequest(charge,...args),observe:metadata=>observeReceipts(charge,metadata)});
    },
    async verifyRevocation(charge,members,freeze,record){
      const profile=resumeTextPath+'/profile';
      const requests=[];
      for(const member of members){
        const current=await textRequest(charge,'textRead',member,profile);
        assert.equal(current.status,200,'J3_NATIVE_REVOCATION_POSITIVE');
        const {revision:expectedRevision,content,siteId}=current.value;
        assert.equal(siteId,member.site);
        const requestId=randomUUID();
        const command=textCommand({siteId,section:'profile',expectedRevision,content,requestId});
        const key={siteId,section:'profile',expectedRevision,requestId,digest:await textCommandDigest(command),
          uid:member.uid,sid:member.sid};
        requests.push({member,command,key});
      }
      native.text.query(hop(charge),revokeJ3Subjects(native.text.target(),{revoked:members[0],expired:members[1]}));
      for(const [index,{member,command,key}] of requests.entries()){
        const read=await textRequest(charge,'textRead',member,profile);
        const expected=index===0?[403]:[401,403];
        assert.ok(expected.includes(read.status),'J3_NATIVE_REVOCATION_READ_DENIAL');
        record({...key,outcome:'pending-rejection'});
        try{
          const write=await textRequest(charge,'textSave',member,resumeTextPath+'/save',command);
          assert.ok(expected.includes(write.status),'J3_NATIVE_REVOCATION_WRITE_DENIAL');
          record({...key,outcome:'rejected'});
        }catch{
          freeze();
          record({...key,outcome:'UNKNOWN'});
          throw Object.assign(Error('J3_NATIVE_REVOCATION_WRITE_UNCONFIRMED'),{status:'UNKNOWN'});
        }
      }
      assert.deepEqual(observeReceipts(charge,requests.map(row=>row.key)),{committed:[],outbox:0,published:0});
      return verifyJ3Receipts(persistedKeys,observeReceipts(charge,persistedKeys));
    },
    async closeAuthority(charge){
      native.text.beginClose();
      charge({safetyMutations:1});
      if(!installationComplete)return native.emergencyClose(hop(charge));
      native.text.query(hop(charge),closeTextWindow(native.text.target()));
      return true;
    },
    async drainServices(){
      try{
        if(worker){
          await worker.dispose();
          assert.ok(await portClosed(target.ports.worker),'J3_NATIVE_WORKER_NOT_CLOSED');
          worker=undefined;
        }
      }finally{await native.text.drain();}
      return true;
    },
    clearSessions(charge){
      charge({safetyMutations:1});
      if(!installationComplete)return native.closeSessions(hop(charge));
      native.text.query(hop(charge),clearTextSessions(native.text.target()));
      return true;
    },
    async observeClosure(charge){
      if(bootstrapWrites.length){
        const uncertainty=await native.reconcileOriginalKeys(hop(charge),bootstrapWrites,created)
          .catch(error=>{mark({bootstrapReconciliation:freezeCode(error)});return false;});
        mark({bootstrapSettlementKnown:uncertainty});
      }
      if(!installationComplete){
        await native.observeIndependentClosure(hop(charge));
        return null;
      }
      const result=JSON.parse(native.text.query(hop(charge),observeClosedText(native.text.target())));
      stopAllowed=verifyJ3Closure(result);
      return result;
    },
    async stopResources({removalAllowed}){
      let workerStopped=true;
      try{
        if(worker){
          await worker.dispose();
          workerStopped=await portClosed(target.ports.worker);
          if(workerStopped)worker=undefined;
        }
      }catch{workerStopped=false;}
      const stopped=await native.closeOwnedResources(undefined,
        workerStopped&&removalAllowed&&stopAllowed&&bootstrapWrites.length===0);
      return workerStopped&&stopped;
    },
  };
}
