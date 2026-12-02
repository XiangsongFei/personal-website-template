import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {nativeBinaries,safeEnv,sha256} from '../j1-a/inputs.mjs';
import {apiLogin,issuer,literal} from '../j1-a/sql.mjs';
import {assertSocketIdentity,child,stopChild,unixRpc,waitForRest} from '../j1-a/target.mjs';
import {bindJ5NativeRpc,j5NativeSignatures,j5OriginalObservation} from '../j5/native-rpc.mjs';
import {j5NativeTarget,j5SceneId,j5SourceInputs} from './native-target.mjs';
import {createJ5SourceQualification,j5SourcePostgrestFunctions} from '../j4/source-qualification.mjs';
import {createJ5SourceFiles} from '../j4/source-files.mjs';
import {j5PrivateWindowSql} from './private-window.mjs';
import {openJ5RpcJournal,openJ5SceneJournal} from './rpc-journal.mjs';
import {bindJ5WorkspaceReads} from './workspace-reads.mjs';
import {createJ5SceneMeter} from './scene-budget.mjs';
import {j5SceneFiles} from './scene-inputs.mjs';
import {j5SceneBuild} from './scene-build.mjs';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {workspaceScopeHeader} from '../../lib/editor/introduction-dto.ts';
import {emptyTextContent,textSections} from '../../lib/editor/resume-text.ts';
import {assetMime} from '../../lib/assets/contract.ts';
import {applyInstallPlan,loadInstallPlan} from '../j2/install-plan.mjs';
import {readJ2BusinessRecovery} from '../j2/business-recovery-observations.mjs';
import {nativeInstallDriver} from '../j2/native.mjs';
import {stockStorageInputs} from '../j2/stock-storage.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';
import {openS49UsersWorker} from '../s49/users-worker.mjs';
import {originalWriteObservationSql} from '../s49/write-journal.mjs';
import {j5PublishedOwnerFixture} from '../../tests/fixtures/j5-published-owner.mjs';
import {verifyJ5TransactionQualification} from '../../tests/fixtures/j5-transaction-qualification.mjs';
import {verifyJ5NativeBrowsers} from '../../tests/fixtures/j5-native-browser.mjs';
import {runtime} from '../../tests/runtime.mjs';

async function verifyClosedPostgrest({run,tools,target,identity,database}){
  const sql=input=>target.queryDatabase(database,input).trim();
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk={...publicKey.export({format:'jwk'}),kid:run,alg:'ES256',use:'sig'};
  const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const owners=Array.from({length:2},()=>{
    const uid=randomUUID(),sid=randomUUID(),siteId=randomUUID();
    const payload={sub:uid,session_id:sid,iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,
      exp:Math.floor(Date.now()/1000)+60};
    const input=part({alg:'ES256',kid:run})+'.'+part(payload);
    return {uid,sid,siteId,token:input+'.'+sign('sha256',Buffer.from(input),
      {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
  });
  let rest,socketIdentity;
  try{
    sql(`ALTER ROLE ${apiLogin} LOGIN PASSWORD NULL;`);
    rest=await child(tools.rest,target.root,[],{
      PGRST_DB_URI:target.dsn(apiLogin,database),PGRST_DB_SCHEMAS:'site_api',PGRST_DB_CONFIG:'false',
      PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'1',PGRST_OPENAPI_MODE:'disabled',PGRST_JWT_AUD:'authenticated',
      PGRST_JWT_SECRET:JSON.stringify({keys:[jwk]}),PGRST_SERVER_UNIX_SOCKET:target.restSocket,
      PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'info',
    },'j5-closed-postgrest');
    const log=join(target.root,'j5-closed-postgrest.log');
    let loaded;
    for(let i=0;i<60&&!loaded;i++){
      assert.equal(rest.exitCode,null,'J5_CLOSED_POSTGREST_EXITED');
      loaded=readFileSync(log,'utf8').match(/Schema cache loaded \d+ Relations?[,;] \d+ Relationships?[,;] (\d+) (?:Functions?|RPCs?)/i);
      if(!loaded)await wait(100);
    }
    assert.ok(Number(loaded?.[1])>=j5NativeSignatures.length,'J5_CLOSED_POSTGREST_SCHEMA');
    socketIdentity=await waitForRest(rest,target.restSocket);
    const charges=[];
    const rpc=bindJ5NativeRpc({run,identity,socketPath:target.restSocket,owners,jwk,
      charge:cost=>charges.push(cost),record:()=>{assert.fail('closed preflight dispatched a write');},
      observe:statement=>sql(statement)==='t'});
    const [owner]=owners;
    for(const [signature,action] of j5NativeSignatures.map((name,i)=>[name,['read','read','current','receipt'][i]])){
      const path=signature.slice('site_api.'.length).split('(')[0];
      const body={target:owner.siteId,action,command:action==='receipt'?{requestId:randomUUID()}:null};
      const response=await rpc.fetch(new Request('https://users.appearance.example.invalid/rpc/'+path,{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},body:JSON.stringify(body)}));
      assert.deepEqual([response.status,(await response.json()).code],[403,'42501'],path);
    }
    assert.equal(charges.filter(row=>row.rpc===1).length,4);
    assert.equal(charges.filter(row=>row.keyReads===1).length,1);
    assert.deepEqual(rpc.pending(),[]);
    const command={requestId:randomUUID()},original={native:'j5_owner_private_restore',requestId:command.requestId,
      siteId:owner.siteId,uid:owner.uid,sid:owner.sid,wireSHA256:sha256(JSON.stringify(command))};
    assert.equal(sql(j5OriginalObservation({run,identity},original,command)),'f');
    assert.throws(()=>sql(j5OriginalObservation({run,identity:'0'.repeat(64)},original,command)),/J1_A_NATIVE_PSQL/);
  }finally{
    try{await stopChild(rest);}
    finally{sql(`ALTER ROLE ${apiLogin} NOLOGIN PASSWORD NULL;`);}
    assert.ok(await localSocketClosed({path:target.restSocket}));
    if(socketIdentity&&existsSync(target.restSocket)){
      assertSocketIdentity(target.restSocket,socketIdentity);
      unlinkSync(target.restSocket);
    }
  }
  assert.equal(existsSync(target.restSocket),false);
  assert.equal(sql(`SELECT to_json(NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname=${literal(apiLogin)})
    AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`),'true');
}

export async function runJ5NativeScene({profile='j5',priorConfig,candidateBase,
  run=(profile==='j5'?'j5-':'j2-a-')+randomBytes(8).toString('hex'),
  directory='.runtime/goal-b-b1/j5-native-development',artifact='dist',nativeBrowsers=false,
  repeatClosedPreflight=false,pinnedHead,signal,diagnostic=()=>{},
}){
  assert.ok(['j5','j2'].includes(profile));
  const {binding}=JSON.parse(readFileSync(priorConfig,'utf8'));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  const j5Target=profile==='j5';
  const meter=j5Target?createJ5SceneMeter({signal}):null;
  let scene;
  const entries=[];
  let root;
  const target=nativeInstallDriver({run,inputs:{binding:{tools}},stock,interrupted:()=>signal?.aborted===true,
    j5Target,takeJ5:meter?.take,
    save:changes=>{
      if(changes.targetRoot)root=changes.targetRoot;
      scene?.record('foundation',changes);
    },
  });
  let verified=false;
  try{
    if(j5Target){
      mkdirSync(directory,{recursive:true,mode:0o700});
      scene=openJ5SceneJournal({directory:realpathSync(directory),run});
      scene.record('foundation',{build:j5SceneBuild(artifact,pinnedHead)});
    }
    target.start();
    const plan=loadInstallPlan({text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')});
    assert.equal(plan.manifest.entries.length,29);
    await applyInstallPlan(plan,target,{j5Target});
    const foundation=j5Target?target.closedFoundation():null;
    const {socket,postgresSocketPort}=j5Target?j5NativeTarget(run):{socket:root,postgresSocketPort:55471};
    if(j5Target)assert.equal(root,j5NativeTarget(run).root);
    else assert.match(root,/^\/private\/tmp\/ecv-j2a-[A-Za-z0-9]+$/);
    assert.ok(lstatSync(join(socket,'.s.PGSQL.'+postgresSocketPort)).isSocket());
    const sql=(input,settings={})=>foundation?foundation.target.queryDatabase(foundation.database,input,'supabase_admin',settings):
      execFileSync(tools.psql.path,['-XqAt','-v','ON_ERROR_STOP=1','-w','-d','ecv_s49_r02','-U','supabase_admin',
        '-h',socket,'-p',String(postgresSocketPort)],{encoding:'utf8',cwd:root,input,stdio:['pipe','pipe','pipe'],
        env:{...safeEnv,PGOPTIONS:'-c statement_timeout=8000'+Object.entries(settings).map(([key,value])=>' -c '+key+'='+value).join('')},
        timeout:12_000});
    assert.equal(sql("SELECT current_setting('j1a.run'),inet_server_addr() IS NULL;").trim(),run+'|t');
    const j5Sql=['20261202071330_j5_closed_draft_metadata.sql','02-closed-appearance-service.sql','03-closed-method-pairs-service.sql',
      '04-closed-site-version-capture.sql','05-closed-private-site-restore.sql','06-closed-private-workspace.sql'];
    const j6Sql=['../j6/01-closed-public-release.sql','../j6/02-closed-public-media-lease.sql'];
    for(const file of j5Target?j5Sql:[...j5Sql,...j6Sql]){
      const input=readFileSync(new URL('../../supabase/candidates/j5/'+file,import.meta.url),'utf8');
      const stage=file.startsWith('../j6/')?'j6':'j5';
      try{
        meter?.take({sql:1});
        sql(input,{['ecv.'+stage+'_target']:stage+'-closed-local-candidate'});
      }
      catch(error){throw Error(file+': install failed',{cause:error});}
      entries.push({file,sha256:sha256(input)});
    }
    meter?.take({sql:1});
    const observation=JSON.parse(sql(`SELECT json_build_object(
      'native',current_setting('j1a.run')=${literal(run)} AND inet_server_addr() IS NULL,
      'functions',(SELECT count(*) FROM pg_proc WHERE pronamespace='site_api'::regnamespace AND proname LIKE 'j5_owner_%'),
      'acl',NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN pg_roles r WHERE p.pronamespace='site_api'::regnamespace
        AND p.proname LIKE 'j5_owner_%' AND r.rolname IN ('anon','authenticated','service_role','authenticator')
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')),
      'closed',NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE enabled)
        AND NOT has_function_privilege('authenticated','site_api.j5_private_workspace(text,uuid,text,jsonb)','EXECUTE'),
      'j6Closed',${j5Target?`to_regclass('site_private.j6_runtime') IS NULL
        AND to_regprocedure('site_api.j6_current_public_release(text)') IS NULL`:`NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE owner_enabled OR read_enabled)
        AND NOT EXISTS(SELECT FROM site_private.j6_release_material)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE enabled OR reader_uid IS NOT NULL)
        AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
        AND NOT has_function_privilege('anon','site_api.j6_current_public_release(text)','EXECUTE')
        AND NOT has_function_privilege('authenticated','site_api.j6_owner_release(uuid,text,jsonb)','EXECUTE')`},
      'files',NOT EXISTS(SELECT FROM storage.objects),
      'sessions',NOT EXISTS(SELECT FROM auth.sessions),
      'grants',NOT EXISTS(SELECT FROM site_private.business_session_grants));`));
    assert.deepEqual(observation,{native:true,functions:4,acl:true,closed:true,j6Closed:true,files:true,sessions:true,grants:true});
    if(foundation){
      if(repeatClosedPreflight)await verifyClosedPostgrest({run,tools,...foundation});
      const runInputs=j5SourceInputs(run),observations=[],metadataCharges=[];
      const charge=meter.take;
      const publishedOwner=j5PublishedOwnerFixture({run,identity:foundation.identity,sql,charge,
        persist:evidence=>scene.record('baseline',evidence)});
      publishedOwner.install();
      const origin=j5NativeTarget(run).workerOrigin, credentials=new Map();
      let worker,files,gateway,metadataHandler,readHandler;
      const unavailable=()=>Response.json({code:'42501'},{status:403});
      const source=createJ5SourceQualification({run,foundation,tools,runInputs,siteKeys:runInputs.siteKeys,
        postgrestFunctions:j5SourcePostgrestFunctions+1,developmentBaseline:true,deferHistory:true,take:charge,freeze:meter.freeze,signal,
        persist(value){scene.record('qualification',value);observations.push(structuredClone(value));}});
      try{
        const {auth,accounts,publicKey}=await source.start();
        worker=runtime({bindings:{
          USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_SUPABASE_URL:new URL(issuer).origin,
          USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
          USERS_PRIVATE_ASSETS_MODE:'candidate',USERS_J5_METADATA_MODE:'candidate',
          USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',USERS_HISTORY_MODE:'synthetic',
        },outboundService:request=>auth.fromWorker(request),
        serviceBindings:{
          USERS_PRIVATE_ASSETS:request=>files?.handle(request)??unavailable(),
          USERS_J5_METADATA_RPC:request=>metadataHandler?.(request)??unavailable(),
          ...Object.fromEntries(['USERS_INTRODUCTION_RPC','USERS_RESUME_TEXT_RPC','USERS_HISTORY_RPC']
            .map(name=>[name,request=>readHandler?.(request)??unavailable()])),
        }},artifact);
        const dispatch=(path,options)=>{
          charge({worker:1});
          return worker.dispatchFetch(origin+path,{redirect:'manual',...options});
        };
        for(const slot of ['alice','bob']){
          const {email,password}=accounts[slot];
          const response=await dispatch('/api/account/login',{method:'POST',
            headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password})});
          assert.equal(response.status,200,'J5_REAL_OWNER_PASSWORD');
          await response.body?.cancel();
          const {headers}=response;
          const cookie=headers.getSetCookie().filter(value=>value.startsWith('__Host-ecv-users-session'))
            .map(value=>value.split(';',1)[0]).join('; ');
          assert.ok(cookie);
          const shell=await dispatch('/dashboard/files',{method:'HEAD',headers:{cookie}});
          assert.equal(shell.status,200);
          const scope=shell.headers.get(workspaceScopeHeader);
          assert.match(scope,/^[a-f0-9]{64}$/);
          credentials.set(slot,{cookie,[workspaceScopeHeader]:scope});
        }
        const qualification=await source.qualify(runInputs.sourceRunId);
        assert.deepEqual(qualification.owners.map(owner=>owner.uid),['alice','bob'].map(slot=>runInputs.accounts[slot].uid));
        assert.deepEqual(qualification.owners.map(owner=>owner.siteRequest),Object.values(runInputs.siteKeys));
        assert.equal(qualification.observation.receipts,2);
        assert.equal(qualification.observation.liveSessions,3);
        const witnesses=observations.find(row=>row.services)?.services;
        assert.equal(witnesses.auth.version,'v2.198.0');
        assert.equal(witnesses.history,undefined);
        charge({sql:1});
        assert.equal(sql('SELECT NOT read_enabled AND NOT joint_qualification FROM site_private.s410_history_runtime;').trim(),'t');
        const owners=qualification.owners.map((owner,index)=>({...owner,token:qualification.ownerTokens[index]}));
        const metadata=bindJ5NativeRpc({run,identity:foundation.identity,socketPath:qualification.socketPath,owners,jwk:publicKey,
          charge(value){charge(value);metadataCharges.push(value);},record:()=>assert.fail('closed native metadata dispatched a write'),
          observe:()=>assert.fail('closed native metadata read an original key')});
        for(const owner of owners){
          const response=await metadata.fetch(new Request('https://users.appearance.example.invalid/rpc/j5_owner_site_version',{
            method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},
            body:JSON.stringify({target:owner.siteId,action:'current',command:null}),
          }));
          assert.deepEqual([response.status,(await response.json()).code],[403,'42501']);
        }
        assert.deepEqual(metadataCharges,[{binding:1},{rpc:1},{binding:1},{rpc:1}]);
        const journal=openJ5RpcJournal({directory:realpathSync(directory),run});
        try{
          const evidence={};
          const persist=value=>{scene.record('file',value);Object.assign(evidence,value);};
          files=createJ5SourceFiles({run,runId:runInputs.sourceRunId,foundation,qualification,auth,publicKey,
            take:charge,freeze:meter.freeze,persist,signal,
            async readHttp(requestOrigin,path,{headers}){
              assert.equal(requestOrigin,origin);
              const res=await dispatch(path,{headers});
              return {status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())};
            },
            credentialFor:actor=>credentials.get(owners.find(owner=>owner.uid===actor.uid)?.slot),
          });
          const upload=await prepareJ5NativeFiles({run,files,dispatch,credentials,origin,evidence,sql,charge});
          await files.retireForWorkspace();
          await source.armHistory();
          const grants=observations.find(row=>row.historyArmed)?.historyArmed;
          assert.deepEqual(grants.map(row=>row.business_grant_id).sort(),owners.map(owner=>owner.grantId).sort());
          assert.equal(meter.snapshot().normal.historyGrants,2);
          const browser=nativeBrowsers?async (metadata,namedVersion)=>{
            metadataHandler=metadata;
            readHandler=bindJ5WorkspaceReads({run,socketPath:qualification.socketPath,owners,charge});
            const screenshots=join(realpathSync(directory),run+'-screenshots');
            mkdirSync(screenshots,{mode:0o700});
            gateway=await openS49UsersWorker({root:foundation.target.root,auth,listenPort:j5NativeTarget(run).workerPort,
              makeRuntime:()=>worker,budget:{http(){}},recordHttp(){},recordDispatched(){},
              dispatch(_request,forward){charge({worker:1,browser:1});return forward();},
            });
            assert.equal(gateway.origin,origin);
            return verifyJ5NativeBrowsers({browserBinding:binding.browser,origin,root:foundation.target.root,
              evidence:screenshots,cookie:credentials.get('alice').cookie,namedVersion});
          }:null;
          const {workspace}=await exercisePrivateWorkspace({run,foundation,sql,qualification,owners,publicKey,journal,upload,browser,meter,
            publisher:publishedOwner.connect(owners[0],qualification.socketPath)});
          scene.record('workspace',{workspace,upload,journal:journal.path});
          diagnostic({workspace,upload,journal:journal.path,scene:scene.path});
        }finally{journal.close();}
      }finally{
        meter.freeze();
        let closed;
        try{await files?.close();}
        finally{
          try{
            if(gateway)assert.equal(await gateway.close(),true);
            else await worker?.dispose();
          }
          finally{closed=await source.close();}
        }
        assert.deepEqual([closed.historyGrants,closed.sessions,closed.refreshTokens,closed.clients,closed.executables],[0,0,0,0,0]);
        const fileClosure=files?.verifyClosed();
        scene.record('retirement',{closed,fileClosure});
      }
      const opened=observations.find(row=>row.services),retired=observations.find(row=>row.closed);
      diagnostic({run,devOnly:true,auth:opened.services.auth,postgrest:opened.services.postgrest,
        committedOwners:opened.observed.rows.map(owner=>({slot:owner.slot,site:owner.siteCommit,
          proof:owner.registerCommit,grant:owner.grantCommit})),historyGrants:observations.find(row=>row.historyArmed).historyArmed.length,
        usage:retired.qualificationUsage,metadataProbes:{rpc:2,denied:2},closed:retired.closed,services:retired.closedServices});
    }
    else{
      const cluster=sql(`SELECT encode(sha256(convert_to(system_identifier::text||'/'||
        (SELECT oid::text FROM pg_database WHERE datname=current_database()),'UTF8')),'hex') FROM pg_control_system();`).trim();
      const proof=readJ2BusinessRecovery({observe:sql,pointId:randomUUID(),cluster,
        snapshotSHA256:sha256('empty observer integration '+run),siteIds:[randomUUID(),randomUUID()],stage:'source-before'});
      assert.equal(Object.keys(proof.gates).length,9);
      assert.deepEqual(proof.domains,{});
      assert.deepEqual(proof.assets,[]);
    }
    verified=true;
  }finally{
    meter?.freeze();
    try{
      const close=await target.close(verified);
      scene?.record('usage',{close,usage:meter.snapshot(),targetRemoved:!existsSync(root??'/')});
      assert.equal(close.verified,true);
      if(verified){
        assert.equal(existsSync(root),false);
        if(j5Target)diagnostic({run,targetRemoved:true,foundationUsage:close.counts,usage:meter.snapshot()});
      }
    }finally{
      scene?.close();
    }
  }
  assert.equal(entries.length,j5Target?6:8);
  return {run,removed:!existsSync(root),evidence:scene?.path,usage:meter?.snapshot()};
}

async function prepareJ5NativeFiles({run,files,dispatch,credentials,origin,evidence,sql,charge}){
  const samples=await j5SceneFiles();
  const headers=credentials.get('alice');
  const observe=key=>{
    const intent=evidence.writeIntents.at(-1);
    assert.equal(intent.intent.requestId,key);
    assert.equal(intent.state,'ready');
    charge({sql:1,keyReads:1});
    return JSON.parse(sql('BEGIN READ ONLY;\n'+originalWriteObservationSql(intent)+'\nROLLBACK;').trim());
  };
  await files.open();
  let revision=0;
  const verified=[];
  try{
    for(const {kind,name,bytes} of samples){
      files.beginCase();
      const mime=assetMime(kind),requestId=j5SceneId(run,'file/upload/'+kind),expected=sha256(bytes);
      const response=await dispatch('/api/files/upload',{method:'POST',headers:{...headers,origin,'content-type':mime,
        'x-asset-kind':kind,'x-request-id':requestId,'x-asset-name':name},body:bytes});
      const receipt=await response.json();
      assert.equal(response.status,200,'J5_FILE_STAGE_UPLOAD '+kind+' '+JSON.stringify(receipt));
      const {assetId}=receipt;
      assert.deepEqual(receipt,{assetId,requestId,state:'ready'});
      const original=observe(requestId);
      assert.equal(original.assetId,assetId);
      assert.equal(original.sha256,expected);
      const content=await dispatch('/api/files/'+assetId+'/content',{headers});
      assert.equal(content.status,200,'J5_FILE_STAGE_CONTENT '+kind);
      assert.deepEqual(Buffer.from(await content.arrayBuffer()),Buffer.from(bytes));
      if(kind!=='image'){
        files.beginCase();
        const key=j5SceneId(run,'file/reference/'+kind);
        const reference=await dispatch('/api/files/reference',{method:'POST',headers:{...headers,origin,'content-type':'application/json'},
          body:JSON.stringify({requestId:key,slot:kind,assetId,expectedRevision:revision})});
        const acknowledgement=await reference.json();
        assert.equal(reference.status,200,'J5_FILE_STAGE_REFERENCE '+kind+' '+JSON.stringify(acknowledgement));
        revision++;
        assert.deepEqual(acknowledgement,{requestId:key,state:'ready',assetId,revision});
        assert.deepEqual(observe(key),{assetId,revision});
      }
      verified.push({kind,originalKey:requestId,...original,byteLength:bytes.byteLength});
    }
    assert.equal(new Set(verified.map(row=>row.nativeVersion)).size,4);
    return verified;
  }catch(error){
    const reconciliation=await files.reconcile(error);
    throw Error('J5_FILE_STAGE '+JSON.stringify(reconciliation),{cause:error});
  }
}

export function bilingualSections(run,project,zhMethod,enMethod,recordId=section=>j5SceneId(run,'record/'+section)){
  const content=Object.fromEntries(textSections.map(section=>[section,emptyTextContent(section)]));
  const translations=(field,zh,en)=>({zh:{[field]:zh},en:{[field]:en}});
  const entries=(section,field,zh,en,extra={})=>({entries:[{id:recordId(section),position:0,
    translations:translations(field,zh,en),...extra}]});
  content.profile.translations.zh.name='合成履历';
  content.profile.translations.en.name='Synthetic resume';
  content.contact.translations=translations('contactLabel','联系方式','Get in touch');
  content.links.shared.emailLabel='Synthetic public email';
  content['site-text'].translations=translations('updatedAtLabel','本机更新时间','Local update time');
  content.education=entries('education','title','示例学校','Example school',{category:null});
  content.experience=entries('experience','organization','示例机构','Example organization');
  content.skills=entries('skills','title','示例技能','Example skill');
  content.awards=entries('awards','name','示例奖项','Example award');
  content.projects={entries:[{id:project,position:0,translations:translations('title','双语项目','Bilingual project'),
    methods:{zh:[{id:zhMethod,position:0,value:'中文方法'}],en:[{id:enMethod,position:0,value:'English method'}]}}]};
  return content;
}

async function exercisePrivateWorkspace({run,foundation,sql,qualification,owners,publicKey,journal,upload,publisher,browser,meter}){
  const {identity}=foundation;
  const window=j5PrivateWindowSql({run,identity},qualification,{afterFiles:true,durationSeconds:browser?200:90}),events=[],charges=[];
  let qualifyProof,browserProof;
  const id=label=>j5SceneId(run,'workspace/'+label);
  const lostReplyKey=id('version-lost-reply');
  const charge=cost=>{meter.take(cost);charges.push(cost);};
  const statement=input=>{charge({sql:1});return sql(input);};
  const metadata=bindJ5NativeRpc({run,identity,socketPath:qualification.socketPath,owners,jwk:publicKey,workspace:true,lostReplyKey,
    charge,record(event){journal.record(event);events.push(event);},observe:query=>sql(query).trim()==='t'});
  const [alice,bob]=owners;
  const call=(owner,resource,action,command=null)=>metadata.fetch(new Request('https://users.appearance.example.invalid/rpc/'+resource,
    {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+owner.token},
      body:JSON.stringify({target:owner.siteId,action,command})}));
  const version='j5_owner_site_version';
  const read=async(owner,id)=>{
    const response=await call(owner,version,id?'version':'current',id?{id}:null);
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    return response.json();
  };
  const confirmOriginal=async requestId=>{
    const original=events.find(row=>row.requestId===requestId&&row.state==='acknowledged');
    assert.ok(original);
    const {state,status,...key}=original;
    assert.equal(await metadata.confirm(key),true);
  };
  const confirms=async(owner,resource,action,command)=>{
    const response=await call(owner,resource,action,command);
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    await confirmOriginal(command.requestId);
    return response.json();
  };
  try{
    statement(window.open);
    publisher.open();
    await publisher.introduction(await read(alice),{zh:'合成站点已发布简介',en:'Published synthetic site introduction'});
    const publicPointer=await publisher.publish();
    const retireShare=await publisher.provisionShare(upload.find(row=>row.kind==='pdf-en'));
    const publicState=()=>statement(`SELECT json_build_object(
      'pointers',(SELECT json_agg(row_to_json(p) ORDER BY site_id) FROM site_data.site_publications p),
      'snapshots',(SELECT jsonb_agg(to_jsonb(s) ORDER BY site_id,id) FROM site_data.published_snapshots s),
      'publicProjection',(SELECT jsonb_agg(to_jsonb(s) ORDER BY site_id,snapshot_id) FROM site_private.s411_snapshot_text s),
      'outbox',(SELECT jsonb_agg(to_jsonb(o) ORDER BY site_id,publication_revision) FROM site_private.publication_outbox o),
      'shares',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM site_private.pdf_shares s),
      'publicationAcl',has_function_privilege('authenticated','site_api.publish_site(uuid,jsonb,text)','EXECUTE')
      OR has_function_privilege('authenticated','site_api.unpublish_site(uuid,jsonb,text)','EXECUTE')
      OR has_function_privilege('authenticated','site_api.save_text_draft(uuid,jsonb,text)','EXECUTE'));`).trim();
    const publishedBefore=publicState(),{snapshots,publicProjection,outbox,shares,publicationAcl}=JSON.parse(publishedBefore);
    assert.equal(snapshots.length,1);
    assert.equal(snapshots[0].id,publicPointer.snapshotId);
    assert.equal(publicProjection.length,1);
    assert.equal(publicProjection[0].snapshot_id,publicPointer.snapshotId);
    assert.equal(outbox.length,1);
    assert.equal(shares.length,1);
    assert.equal(shares[0].revoked_at,null);
    assert.equal(publicationAcl,false);
    charge({rpc:1});
    const legacyFile=await unixRpc(qualification.socketPath,'s49_file_ready',
      {asset_key:upload[0].assetId},alice.token);
    assert.deepEqual([legacyFile.status,legacyFile.body.code],[403,'42501']);
    const initial=await read(alice),other=await read(bob);
    assert.deepEqual([initial.basis.siteId,other.basis.siteId],[alice.siteId,bob.siteId]);
    charge({rpc:1});
    const cross=await unixRpc(qualification.socketPath,'j5_private_workspace',
      {rpc_key:version,target:bob.siteId,action:'current',command:null},alice.token);
    assert.deepEqual([cross.status,cross.body.code],[403,'42501']);
    const savedIntroduction={zh:'整站版本的中文私人简介',en:'Private introduction in the named version'};
    await publisher.introduction(initial,savedIntroduction);
    const [projectId,zhMethodId,enMethodId,pairId]=['project','method-zh','method-en','method-pair'].map(id);
    const sections=bilingualSections(run,projectId,zhMethodId,enMethodId);
    for(const section of textSections)await publisher.section(section,initial.basis.sections[section],sections[section]);
    const pairs=[{id:pairId,projectId,zhMethodId,enMethodId}];
    await confirms(alice,'j5_owner_method_pairs','save',{requestId:id('save-method-pair'),expectedRevision:0,
      projectRevision:1,pairs});
    const projectImage=upload.find(row=>row.kind==='image');
    await publisher.reference(initial.basis.files,'project:'+projectId,projectImage.assetId,projectId);
    const appearance={...defaultPreviewAppearance,palette:'indigo'};
    const saved=await confirms(alice,'j5_owner_appearance','save',{requestId:id('save-appearance'),expectedRevision:0,appearance});
    assert.equal(saved.snapshot.revision,1);
    const updated=await read(alice);
    assert.equal(updated.material.appearance.palette,'indigo');
    const name='Native development snapshot';
    const named=await confirms(alice,version,'create',{requestId:id('version-create'),name,expected:updated.basis});
    assert.ok(named.versionId);
    const immutable=await read(alice,named.versionId);
    assert.deepEqual(immutable.material.introduction.entries[0].translations,savedIntroduction);
    assert.deepEqual(immutable.material.methodPairs,pairs);
    assert.equal(immutable.material.files.length,4);
    assert.ok(immutable.material.files.every(ref=>upload.some(file=>file.assetId===ref.assetId&&file.nativeVersion===ref.nativeVersion
      &&file.sha256===ref.sha256)));
    await publisher.introduction(updated,{zh:'后续修改的私人简介',en:'Subsequently edited private introduction'});
    const changedProject=structuredClone(sections.projects);
    changedProject.entries[0].translations={zh:{title:'更新项目名称'},en:{title:'Updated project title'}};
    await publisher.section('projects',updated.basis.sections.projects,changedProject);
    await publisher.reference(updated.basis.files,'avatar',null,projectId);
    await confirms(alice,'j5_owner_appearance','save',{requestId:id('change-appearance'),expectedRevision:1,
      appearance:defaultPreviewAppearance});
    const changed=await read(alice);
    assert.equal(changed.basis.appearance,2);
    assert.equal(changed.material.sections.projects.entries[0].translations.en.title,'Updated project title');
    assert.equal(changed.material.files.some(row=>row.slot==='avatar'),false);
    assert.notDeepEqual(changed.material,immutable.material);
    let restore={requestId:id('restore-without-browser'),sourceVersionId:named.versionId,expected:changed.basis};
    let restored;
    if(browser){
      browserProof=await browser(async request=>{
        const {action,command}=await request.clone().json();
        const response=await metadata.fetch(request);
        if(response.ok&&['create','restore'].includes(action)){
          const original=events.find(row=>row.requestId===command.requestId&&row.state==='acknowledged');
          assert.ok(original);
          const {state,status,...key}=original;
          assert.equal(await metadata.confirm(key),true);
          if(action==='restore'){
            restore=command;
            restored=await response.clone().json();
          }
        }
        return response;
      },name);
      assert.ok(restored,'J5_BROWSER_RESTORE_ORIGINAL_MISSING');
    }else restored=await confirms(alice,'j5_owner_private_restore','restore',restore);
    assert.equal(restored.destination,'private-draft');
    const replay=await call(alice,'j5_owner_private_restore','restore',restore);
    assert.deepEqual(await replay.json(),restored);
    const latest=await read(alice);
    assert.equal(latest.basis.appearance,3);
    assert.equal(latest.basis.introduction,4);
    assert.deepEqual(latest.material.introduction,immutable.material.introduction);
    assert.equal(latest.material.appearance.palette,'indigo');
    assert.equal(latest.basis.sections.projects,3);
    assert.deepEqual(latest.material.sections,immutable.material.sections);
    assert.deepEqual(latest.material.methodPairs,pairs);
    assert.deepEqual(latest.material.files,immutable.material.files);
    assert.deepEqual(await read(alice,named.versionId),immutable);
    assert.equal(publicState(),publishedBefore);
    const lost={requestId:lostReplyKey,name:'Original receipt recovery',expected:latest.basis};
    const unacknowledged=await call(alice,version,'create',lost);
    assert.deepEqual([unacknowledged.status,(await unacknowledged.json()).code],[503,'COMMIT_UNKNOWN']);
    assert.equal(metadata.pending()[0].requestId,lostReplyKey);
    const recovered=await call(alice,version,'receipt',lost);
    assert.equal(recovered.status,200);
    const receipt=await recovered.json();
    assert.equal(receipt.requestId,lostReplyKey);
    assert.ok(events.some(row=>row.requestId===lostReplyKey&&row.state==='persisted'));
    assert.deepEqual(metadata.pending(),[]);
    assert.deepEqual(await (await call(alice,version,'create',lost)).json(),receipt);
    await retireShare();
    publisher.close();
    assert.equal((await read(bob)).basis.appearance,0);
    qualifyProof=await verifyJ5TransactionQualification({run,foundation,sql,charge,
      owners,read,call,confirm:confirms,confirmOriginal});
    const denied=await call(alice,version,'current');
    assert.deepEqual([denied.status,(await denied.json()).code],[403,'42501']);
  }finally{
    meter.freeze();
    try{publisher.close();}
    finally{
      statement(window.close);
      assert.equal(statement(window.observeClosed).trim(),'t');
    }
  }
  const stopped=await call(bob,version,'current');
  assert.deepEqual([stopped.status,(await stopped.json()).code],[403,'42501']);
  assert.deepEqual(metadata.pending(),[]);
  return {workspace:{windowClosed:true,rejectedCrossSite:true,historyRevocationDenied:true,retiredRpcDenied:true,
    immutableVersionRestored:true,publicPointerUnchanged:true,outboxUnchanged:true,existingShareUnchanged:true,realPublishedOwner:true,sameKeyReplay:true,
    qualifyProof,browserProof,
    independentPersisted:events.filter(row=>row.state==='persisted').length,budget:charges.reduce((sum,cost)=>{
      for(const [key,value] of Object.entries(cost))sum[key]=(sum[key]??0)+value;
      return sum;
    },{})}};
}
