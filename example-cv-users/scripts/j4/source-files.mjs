import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {literal} from '../j1-a/sql.mjs';
import {assertListenerOwner,portClosed,stopChild} from '../j1-a/target.mjs';
import {stockMigrationEnv,storageLogin,storageRole} from '../j2/native.mjs';
import {bindPrivateFiles} from '../s49/bind-private-files.mjs';
import {startS49Child} from '../s49/native-services.mjs';
import {createS49RunControl} from '../s49/run-control.mjs';
import {createWriteJournal} from '../s49/write-journal.mjs';
import {j4RecoveryFence} from './catalog-recovery.mjs';
import {createJ4SourceText} from './source-text.mjs';
import {j5CatalogFence,j5NativeTarget,j5SourceInputs} from '../j5/native-target.mjs';
import {j6CatalogFence,j6NativeTarget,j6aSourceInputs} from '../j6/native-target.mjs';

const database='ecv_s49_r02';
const originalPath=/^\/api\/files\/operations\/([a-f0-9-]+)$/;
const privateOrigin='https://users.assets.example.invalid';
const mediaLookupRole='ecv_j6_stock_media_lookup';
const mediaLookupPolicy='j6_stock_private_bucket_lookup';

// The source uses the reviewed S4.9 file, Permit and Verifier contracts. Its
// database, socket, Stock tree and role are owned by the closed J4 foundation.
export function createJ4SourceFiles(options){
  assert.match(options.run,/^j4-[a-f0-9]{16}$/,'J4_SOURCE_FILES_RUN');
  return createSourceFiles(options);
}

export function createJ5SourceFiles(options){
  return createSourceFiles(options,j5NativeTarget(options.run));
}

export function createJ6BSourceFiles(options){
  assert.match(options.run,/^j6-b-[a-f0-9]{16}$/,'J6_B_SOURCE_FILES_RUN');
  return createSourceFiles(options,j6NativeTarget(options.run));
}

export function createJ6CSourceFiles(options){
  assert.match(options.run,/^j6-c-[a-f0-9]{16}$/,'J6_C_SOURCE_FILES_RUN');
  return createSourceFiles(options,j6NativeTarget(options.run));
}

function createSourceFiles({run,foundation,qualification,runId,auth,publicKey,take,freeze,persist,readHttp,credentialFor,signal},pinned){
  const withMedia=pinned&&run.startsWith('j6-b-'),withShare=pinned&&run.startsWith('j6-c-');
  const withRelease=withMedia||withShare;
  assert.ok(uuid(runId)&&[take,freeze,persist,readHttp,credentialFor].every(fn=>typeof fn==='function'),'J4_SOURCE_FILES_BINDING');
  if(pinned)assert.equal(runId,(withRelease?j6aSourceInputs:j5SourceInputs)(run).sourceRunId,'J5_FILE_SCOPE_RUN');
  const port=pinned?.storagePort??19443;
  const origin=pinned?.workerOrigin??'https://localhost:19441';
  const endpoint='http://127.0.0.1:'+port;
  const root='/private/tmp/ecv-'+run;
  const {target,stage,identity}=foundation;
  assert.equal(foundation.database,database);
  assert.equal(target.root,root);
  assert.equal(target.socket,join(root,'pgsock'));
  assert.equal(target.port,pinned?.postgresSocketPort??55474);
  assert.equal(target.data,join(root,'pg'));
  assert.equal(qualification.socketPath,target.restSocket);
  assert.equal(stage.cwd,join(root,'stock-storage'));
  assert.equal(stage.entry,join(stage.cwd,'dist/start/server.js'));
  assert.equal(stage.node,join(stage.cwd,'toolchain/node-v26.13.1-darwin-arm64/bin/node'));
  assert.ok(publicKey.kid===run+'-source'&&publicKey.kty==='EC'&&publicKey.crv==='P-256'&&publicKey.alg==='ES256'
    &&publicKey.use==='sig'&&[publicKey.x,publicKey.y].every(value=>/^[\w-]{43}$/.test(value))&&publicKey.d===undefined,
    'J4_SOURCE_FILES_PUBLIC_KEY');
  assert.ok(qualification.observation.gatesClosed&&qualification.observation.receipts===2&&qualification.owners.length===2);
  assert.match(qualification.workerToken,/^[\w-]+[.][\w-]+[.][\w-]+$/);
  const safeKey=Object.fromEntries(['kid','kty','crv','alg','use','x','y'].map(key=>[key,publicKey[key]]));
  const fence=withRelease?j6CatalogFence({run,identity}):pinned?j5CatalogFence({run,identity}):j4RecoveryFence({run,label:'source',identity});
  let phase='closed',stock,stockLoginAttempt=false,mediaLookupAttempt=false,control,assetHandler,text,started=false,closing=false,retired=false;
  const pending=new Set(),originals=new Set(),cleanupTasks=[];
  const reserve=()=>{freeze();};
  const sql=input=>{
    take({sql:1,...(closing?{safetyMutations:1}:{})});
    return target.queryDatabase(database,input).trim();
  };
  const readOnly=input=>{
    const normalized=input.trim().replace(/;$/,'');
    return target.queryDatabase(database,'BEGIN READ ONLY;\n'+fence+'\n'+normalized+';\nROLLBACK;').trim();
  };
  const observation=()=>take({sql:1});
  const record=(key,value)=>{
    const result=persist({[key]:value});
    assert.ok(!result||typeof result.then!=='function','J4_SOURCE_FILE_PERSIST_MUST_BE_SYNCHRONOUS');
  };
  const diagnostics={rpc:[],nativeHttp:[],nativeWitness:[]};
  const budget={
    take(kind){
      if(kind==='independentSqlObservations')return observation();
      assert.equal(kind,'fileVerifierMutation');
      take({sql:1,nativeWrites:1});
    },
    http(layer,_route,...categories){
      if(layer==='storage'){
        take({storage:1,...(categories.includes('storageCreates')?{nativeCreates:1}:{nativeReads:1})});
        return;
      }
      assert.equal(layer,'postgrest');
      take({rpc:1,...(categories.includes('originalKeyReads')?{keyReads:1}:{}),
        ...(categories.includes('workerPermits')?{permits:1}:{}),
        ...(categories.includes('fileRpcMutation')?{nativeWrites:1}:{})});
    },
  };
  const assertListener=()=>assertListenerOwner(stock,port);
  const journal=createWriteJournal({origin,budget,readOnly,saveEvidence:record,readHttp});
  journal.setCredentials(credentialFor);

  async function startStorage(mediaRead=false){
    assert.ok(await portClosed(port),'J4_SOURCE_FILE_STORAGE_PORT');
    signal?.throwIfAborted();
    stockLoginAttempt=true;
    if(mediaRead)mediaLookupAttempt=true;
    sql(`BEGIN; ${fence}
      DO $stock$ BEGIN
        IF ${mediaRead?`EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)
          OR NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id=${literal(runId)} AND closed_at IS NOT NULL)
          OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
          OR NOT EXISTS(SELECT FROM storage.objects)
          ${withShare?`OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND reader_enabled)`:
            `OR NOT EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton AND enabled)`}
          OR to_regrole('${mediaLookupRole}') IS NOT NULL
          OR NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
            AND polcmd='r' AND polpermissive AND polroles=ARRAY['authenticated'::regrole::oid] AND polwithcheck IS NULL)
          OR NOT EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND read_enabled AND closes_at>clock_timestamp())`:
          `EXISTS(SELECT FROM site_private.s49_native_runs) OR EXISTS(SELECT FROM storage.objects)`}
          OR NOT EXISTS(SELECT FROM storage.buckets WHERE id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED')
          OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(storageLogin)} AND NOT rolcanlogin AND NOT rolsuper
            AND NOT rolbypassrls AND NOT rolinherit AND NOT rolcreaterole AND NOT rolcreatedb)
          OR pg_has_role(${literal(storageLogin)},${literal(storageRole)},'SET') IS DISTINCT FROM ${mediaRead?'false':'true'}
          OR EXISTS(SELECT FROM pg_stat_activity WHERE usename=${literal(storageLogin)})
        THEN RAISE EXCEPTION 'J4_SOURCE_FILE_STORAGE_BINDING' USING ERRCODE='42501'; END IF;
      END $stock$;
      ${mediaRead?`CREATE ROLE ${mediaLookupRole} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE ON SCHEMA storage TO ${mediaLookupRole};
      GRANT SELECT(id,public) ON storage.buckets TO ${mediaLookupRole};
      CREATE POLICY ${mediaLookupPolicy} ON storage.buckets FOR SELECT TO ${mediaLookupRole}
        USING (session_user=${literal(storageLogin)} AND id='users-site-assets-private' AND NOT public AND versioning_status='ENABLED');
      -- Keep the original expression but omit the revoked private function from
      -- every authenticated SELECT plan in the public-read phase. The metadata
      -- role has no access to storage.objects.
      ALTER POLICY s49_native_read ON storage.objects TO ${mediaLookupRole};
      GRANT ${mediaLookupRole} TO ${storageLogin} WITH ADMIN FALSE,INHERIT FALSE,SET TRUE;`:''}
      ALTER ROLE ${storageLogin} LOGIN PASSWORD NULL;
      COMMIT;`);
    stock=startS49Child(stage.node,[stage.entry],{cwd:stage.cwd,path:join(root,mediaRead?'storage-media-read.log':'storage.log'),env:{
      PATH:'/usr/bin:/bin',...stockMigrationEnv(target,database,run,port),
      ...(mediaRead?{DB_SERVICE_ROLE:mediaLookupRole}:{}),
      TUS_USE_FILE_VERSION_SEPARATOR:'false',JWT_JWKS:JSON.stringify({keys:[safeKey]}),
    }});
    await once(stock,'spawn');
    for(let attempt=0;attempt<40;attempt++){
      signal?.throwIfAborted();
      assert.ok(stock.exitCode===null&&stock.signalCode===null,'J4_SOURCE_FILE_STOCK_EXITED');
      try{assertListener();}
      catch(error){
        if(error.message!=='J1_A_AUTH_LISTENER_OWNER')throw error;
        await wait(100,undefined,{signal});
        continue;
      }
      take({storage:1});
      const health=await fetch(endpoint+'/status',{redirect:'error',signal:AbortSignal.timeout(400)});
      await health.body?.cancel();
      assert.equal(health.status,200,'J4_SOURCE_FILE_STOCK_HEALTH');
      return;
    }
    throw Error('J4_SOURCE_FILE_STOCK_NOT_READY');
  }
  const closed=()=>Response.json({code:'BUSINESS_DENIED'},{status:403,headers:{'Cache-Control':'private, no-store'}});
  return {
    async open({beforeNativeCreate,privateText=false}={}){
      assert.ok(!started&&!closing,'J4_SOURCE_FILES_ALREADY_USED');
      started=true;
      if(pinned)assert.ok(!privateText,'J5_FILE_PHASE_REQUIRES_TEXT_CLOSED');
      control=createS49RunControl({sql,readOnly,countObservation:observation,
        ...(withRelease?{j6FileTarget:{run,identity}}:pinned?{j5Target:{run,identity}}:{j4Target:{run,identity}})});
      if(privateText){
        text=createJ4SourceText({qualification,take,record,readOnly,isActive:()=>phase==='active'});
        await text.verifyClosedRpc();
      }
      record('bucket',control.prepareBucket());
      await startStorage();
      bindPrivateFiles({stack:{label:run,endpoint,sql,database:target.data,output:root,pgSocket:target.socket,
        socketPath:target.restSocket,source:stage.cwd,cleanupTasks},
      budget,auth,qualification,workerToken:qualification.workerToken,...(withRelease?{j6FileRun:run}:pinned?{j5Run:run}:{j4Run:run}),
      assertListener,beforeNativeCreate,batchedReads:privateText,
      usersWorker:{bindAssets(handler){assetHandler=handler;}},
      observeWrite(details){
        const result=journal.observeWrite(details);
        originals.add(details.intent.requestId);
        return result;
      },
      observeOwnerRpc:value=>diagnostics.rpc.push(value),recordNativeHttp:value=>diagnostics.nativeHttp.push(value),
      observeNativeWitness:value=>diagnostics.nativeWitness.push(value)});
      const bounds=control.open({runId,worker:qualification.worker,owners:qualification.owners,generation:qualification.generation,privateText});
      phase='active';
      record('window',bounds);
      return bounds;
    },
    async handleText(request){
      if(!text||phase==='closed')return closed();
      const task=text.handle(request);
      pending.add(task);
      try{return await task;}
      finally{pending.delete(task);}
    },
    stopForUnconfirmedProject(key){
      if(text?.waiting()?.requestId!==key)return false;
      phase='reconcile';
      reserve();
      return true;
    },
    confirmProject(key){
      assert.ok(text,'J4_TEXT_BRIDGE_MISSING');
      return text.confirm(key);
    },
    async handle(request){
      const url=new URL(request.url);
      const key=url.pathname.match(originalPath)?.[1];
      if(url.origin!==privateOrigin||url.search||request.headers.has('cookie')||!assetHandler||
        (request.method==='POST'&&text?.waiting())||
        (phase!=='active'&&!(phase==='reconcile'&&request.method==='GET'&&originals.has(key))))return closed();
      take({binding:1});
      const task=assetHandler(request);
      pending.add(task);
      try{return await task;}
      finally{pending.delete(task);}
    },
    witnessedReads(){return diagnostics.nativeWitness.filter(row=>row.operation==='read'&&row.allowed);},
    beginCase(){journal.beginCase();},
    async reconcile(error){
      assert.equal(phase,'active','J4_SOURCE_FILE_RECONCILIATION_PHASE');
      phase='reconcile';
      reserve();
      // The adapter leaves its prior intent under the original ID. The
      // reserved phase admits GET receipts for that ID and no new mutations.
      return journal.reconcile(error);
    },
    ...(pinned?{async retireForWorkspace(){
      assert.ok(phase==='active'&&!closing&&!retired&&pending.size===0,'J5_FILE_HANDOFF_BUSY');
      journal.assertSettled();
      phase='closed';
      for(const close of cleanupTasks.splice(0))await close();
      control.retireJ5FilePhase();
      await stopChild(stock);
      assert.ok(await portClosed(port),'J5_FILE_HANDOFF_LISTENER');
      record('fileNativeTraffic',diagnostics);
      retired=true;
    }}:{}),
    ...(withRelease?{async openPublicRead(){
      assert.ok(retired&&!closing&&phase==='closed'&&(stock.exitCode!==null||stock.signalCode!==null),'J6_B_MEDIA_STOCK_PHASE');
      phase='public-read';
      await startStorage(true);
      return {origin:endpoint,assertListener};
    }}:{}),
    async close(){
      phase='closed';
      closing=true;
      reserve();
      const failed=[];
      async function finish(label,action){
        try{await action();}
        catch{failed.push(label);}
      }
      await finish('owned-requests',async()=>{
        const done=await Promise.race([
          Promise.allSettled([...pending]).then(()=>true),
          wait(8000,false,{ref:false}),
        ]);
        assert.ok(done&&pending.size===0);
      });
      await finish('verifier-and-witness',async()=>{
        const results=await Promise.allSettled(cleanupTasks.map(task=>task()));
        assert.ok(results.every(result=>result.status==='fulfilled'));
      });
      await finish('file-permissions',()=>{if(!retired)control?.revoke();});
      await finish('stop-stock',()=>stopChild(stock));
      await finish('storage-role',()=>{
        if(stockLoginAttempt)sql(`BEGIN; ${fence} ALTER ROLE ${storageLogin} NOLOGIN PASSWORD NULL;
          ${mediaLookupAttempt?`DO $media$ BEGIN
            IF to_regrole('${mediaLookupRole}') IS NOT NULL THEN
              IF NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
                AND polcmd='r' AND polroles=ARRAY['${mediaLookupRole}'::regrole::oid])
              THEN RAISE EXCEPTION 'J6_B_PRIVATE_POLICY_ROLE_DRIFT' USING ERRCODE='42501'; END IF;
              ALTER POLICY s49_native_read ON storage.objects TO authenticated;
              DROP POLICY IF EXISTS ${mediaLookupPolicy} ON storage.buckets;
              REVOKE ${mediaLookupRole} FROM ${storageLogin};
              REVOKE SELECT(id,public) ON storage.buckets FROM ${mediaLookupRole};
              REVOKE USAGE ON SCHEMA storage FROM ${mediaLookupRole};
              DROP ROLE ${mediaLookupRole};
            END IF;
          END $media$;`:''}
          COMMIT;`);
        if(mediaLookupAttempt){
          take({sql:1});
          assert.equal(readOnly(`SELECT to_regrole('${mediaLookupRole}') IS NULL
            AND NOT EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.buckets'::regclass AND polname='${mediaLookupPolicy}')
            AND EXISTS(SELECT FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='s49_native_read'
              AND polcmd='r' AND polroles=ARRAY['authenticated'::regrole::oid])`),'t');
        }
      });
      await finish('storage-listener',async()=>assert.ok(await portClosed(port)));
      record('fileNativeTraffic',diagnostics);
      if(text)record('privateTextTraffic',text.diagnostics());
      assert.deepEqual(failed,[],'J4_SOURCE_FILE_RETIREMENT');
    },
    verifyClosed(){
      assert.ok(closing&&control,'J4_SOURCE_FILE_CLOSE_NOT_STARTED');
      const closed=control.observeRevoked();
      observation();
      const residue=JSON.parse(readOnly(`SELECT json_build_object(
        'sessions',(SELECT count(*) FROM auth.sessions),
        'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
        'stockLoginClosed',(SELECT NOT rolcanlogin FROM pg_roles WHERE rolname=${literal(storageLogin)}),
        'workers',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`));
      assert.deepEqual(residue,{sessions:0,refreshTokens:0,stockLoginClosed:true,workers:0});
      if(text){
        observation();
        const textClosed=JSON.parse(readOnly(`SELECT json_build_object('windows',(SELECT count(*) FROM s49_text_bridge.windows),
          'contexts',(SELECT count(*) FROM s49_text_bridge.contexts),'execute',has_function_privilege('authenticated',
          'site_api.s49_private_text(text,jsonb)','EXECUTE'));`));
        assert.deepEqual(textClosed,{windows:0,contexts:0,execute:false});
        record('privateTextClosed',textClosed);
      }
      const proof={...closed,...residue};
      record('fileSourceClosed',proof);
      return proof;
    },
  };
}
