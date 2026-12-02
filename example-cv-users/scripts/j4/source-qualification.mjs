import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {join} from 'node:path';
import {uuid} from '../../lib/business/protocol.mjs';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {apiLogin,authLogin,issuer,literal,project} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {prepareGrantBootstrap} from '../s49/grant-bootstrap.mjs';
import {nativeQualification,verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {createS49NativeServices} from '../s49/native-services.mjs';
import {createS49AuthWire} from '../s49/native-wire.mjs';
import {j4RecoveryFence} from './catalog-recovery.mjs';
import {j5CatalogFence,j5NativeTarget,j5SourceInputs} from '../j5/native-target.mjs';
import {j6CatalogFence,j6NativeTarget,j6aSourceInputs} from '../j6/native-target.mjs';

const database='ecv_s49_r02';
const registrar='ecv_s3_registration_login';
const scopes=['create_site','apply_business_grant'];
const signatures=scopes.map(name=>'site_api.'+name+'(jsonb)');
const guardedRoles=[apiLogin,authLogin,registrar];
export const j4SourceQualificationBudget=Object.freeze({
  normal:Object.freeze({auth:24,rpc:6,sql:28,logins:3,grants:2,generations:1,nativeWrites:6,keyReads:2}),
  reserve:Object.freeze({sql:12,safetyMutations:5,keyReads:2}),
});
export const j5SourceQualificationBudget=Object.freeze({
  normal:Object.freeze({...j4SourceQualificationBudget.normal,sql:30,historyGrants:2}),
  reserve:j4SourceQualificationBudget.reserve,
});
export const j5SourcePostgrestFunctions=33;
const j6MediaSourceBudget=Object.freeze({...j5SourceQualificationBudget,
  normal:Object.freeze({...j5SourceQualificationBudget.normal,auth:27,logins:4})});
export const j6aSourcePostgrestFunctions=35;
export const j6aReleasePostgrestFunctions=j6aSourcePostgrestFunctions+3;
export const j6bSourcePostgrestFunctions=j6aSourcePostgrestFunctions+1;
const id=value=>{
  assert.ok(uuid(value),'J4_SOURCE_QUALIFICATION_UUID');
  return literal(value)+'::uuid';
};
const closedBusinessGates=`
  EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
    AND project_ref=${literal(project)} AND auth_issuer=${literal(issuer)})
  AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.text_publication_runtime
    WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
  AND NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE closed_at IS NULL)`;
const closedJ5Gates=`${closedBusinessGates}
  AND EXISTS(SELECT FROM site_private.resume_text_runtime WHERE singleton AND NOT enabled)
  AND EXISTS(SELECT FROM site_private.s410_history_runtime WHERE singleton AND NOT read_enabled AND NOT joint_qualification)
  AND EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND NOT enabled)`;
const closedJ6AGates=`${closedJ5Gates}
  AND EXISTS(SELECT FROM site_private.j6_runtime WHERE singleton AND NOT owner_enabled AND NOT read_enabled)
  AND EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
  AND NOT EXISTS(SELECT FROM site_private.s411_publication_grants WHERE revoked_at IS NULL)`;

export function j4SourceQualificationSql({run,identity}){
  return sourceQualificationSql(j4RecoveryFence({run,label:'source',identity}));
}

function sourceQualificationSql(fence,j5=false,j6a=false,readerSlot=null){
  const business=j6a?closedJ6AGates:j5?closedJ5Gates:closedBusinessGates;
  const gates=readerSlot==='media-reader'?business+` AND EXISTS(SELECT FROM site_private.j6_media_runtime WHERE singleton
    AND NOT enabled AND reader_uid IS NULL AND reader_sid IS NULL)
    AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases WHERE expires_at>clock_timestamp())`:
    readerSlot==='pdf-reader'?business+` AND EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton
      AND NOT owner_enabled AND NOT reader_enabled AND reader_uid IS NULL AND reader_sid IS NULL)
      AND NOT EXISTS(SELECT FROM site_private.pdf_share_grants WHERE revoked_at IS NULL)
      AND NOT EXISTS(SELECT FROM site_private.pdf_share_read_leases)`:business;
  const transaction=body=>'BEGIN;\n'+fence+'\n'+body+'\nCOMMIT;';
  const query=body=>'BEGIN READ ONLY;\n'+fence+'\n'+body+'\nROLLBACK;';
  const execPrivileges=`SELECT 1 FROM pg_proc p CROSS JOIN (
    SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator')) r
    WHERE p.pronamespace='site_api'::regnamespace AND has_function_privilege(r.oid,p.oid,'EXECUTE')`;
  const locked=`SELECT FROM pg_roles WHERE rolname IN(${guardedRoles.map(literal).join(',')}) AND rolcanlogin`;
  return {
    openAuth:transaction(`
      DO $auth$ BEGIN
        IF NOT (${gates}) OR EXISTS(${execPrivileges}) OR EXISTS(${locked})
          OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM auth.sessions) OR EXISTS(SELECT FROM auth.refresh_tokens)
          OR EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM site_private.business_session_grants)
          OR EXISTS(SELECT FROM site_private.proof_generations)${j5||j6a?' OR EXISTS(SELECT FROM site_private.s410_history_grants)':''}
          OR EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid())
          OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=${literal(authLogin)}
            AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit)
        THEN RAISE EXCEPTION 'J4_SOURCE_REQUIRES_CLOSED_EMPTY_TARGET' USING ERRCODE='42501'; END IF;
      END $auth$;
      ALTER ROLE ${authLogin} LOGIN PASSWORD NULL;`),
    openBootstrap:transaction(`
      DO $bootstrap$ BEGIN
        IF NOT (${gates}) OR EXISTS(${execPrivileges})
          OR EXISTS(SELECT FROM s49_bootstrap.scopes) OR EXISTS(SELECT FROM s49_bootstrap.contexts)
          OR (SELECT count(*) FROM auth.users)<>3 OR (SELECT count(*) FROM auth.sessions)<>3
          OR EXISTS(SELECT FROM site_data.sites) OR EXISTS(SELECT FROM site_private.business_session_grants)
        THEN RAISE EXCEPTION 'J4_SOURCE_BOOTSTRAP_SCOPE' USING ERRCODE='42501'; END IF;
      END $bootstrap$;
      GRANT EXECUTE ON FUNCTION ${signatures.join(',')} TO authenticated;`),
    closeBootstrap:transaction(`
      REVOKE EXECUTE ON FUNCTION ${signatures.join(',')} FROM authenticated;
      ALTER ROLE ${registrar} NOLOGIN PASSWORD NULL;`),
    closeIdentity:transaction(`
      SELECT pg_advisory_xact_lock(3303,5);
      DO $closed$ BEGIN
        IF NOT (${gates}) OR EXISTS(${execPrivileges})
          OR EXISTS(SELECT FROM s49_bootstrap.contexts)
          OR EXISTS(SELECT FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid())
        THEN RAISE EXCEPTION 'J4_SOURCE_IDENTITY_NOT_DRAINED' USING ERRCODE='42501'; END IF;
      END $closed$;
      ALTER ROLE ${authLogin} NOLOGIN PASSWORD NULL;
      ALTER ROLE ${apiLogin} NOLOGIN PASSWORD NULL;
      ALTER ROLE ${registrar} NOLOGIN PASSWORD NULL;
      UPDATE s49_bootstrap.scopes SET closed_at=clock_timestamp() WHERE closed_at IS NULL;
      UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE revoked_at IS NULL;
      UPDATE site_private.proof_generations SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;${j5||j6a?`
      UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL;`:''}
      DELETE FROM auth.refresh_tokens;
      DELETE FROM auth.sessions;`),
    observeClosed:query(`
      SELECT json_build_object('gatesClosed',(${gates}),
        'grants',(SELECT count(*) FROM site_private.business_session_grants WHERE revoked_at IS NULL),
        'generations',(SELECT count(*) FROM site_private.proof_generations WHERE revoked_at IS NULL),
        'scopes',(SELECT count(*) FROM s49_bootstrap.scopes WHERE closed_at IS NULL),
        'contexts',(SELECT count(*) FROM s49_bootstrap.contexts),
        'executables',(SELECT count(*) FROM (${execPrivileges}) acl),
        'logins',(SELECT count(*) FROM (${locked.replace('SELECT FROM','SELECT 1 FROM')}) roles),${j5||j6a?`
        'historyGrants',(SELECT count(*) FROM site_private.s410_history_grants WHERE revoked_at IS NULL),`:''}
        'sessions',(SELECT count(*) FROM auth.sessions),'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
        'clients',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()));`),
  };
}

export function observeJ4SourceOriginalKeys({run,identity},originals){
  return observeSourceOriginalKeys(j4RecoveryFence({run,label:'source',identity}),originals);
}

function observeSourceOriginalKeys(fence,originals){
  assert.equal(originals.owners.length,2,'J4_SOURCE_ORIGINAL_OWNER_COUNT');
  assert.deepEqual(originals.owners.map(owner=>owner.slot),['alice','bob']);
  const expected=originals.owners.map(owner=>'('+[literal(owner.slot),id(owner.uid),id(owner.sid),id(owner.siteRequest),id(owner.proofId)].join(',')+')');
  return `BEGIN READ ONLY;
  ${fence}
  WITH expected(slot,uid,sid,request_id,proof_id) AS (VALUES ${expected.join(',')})
  SELECT json_build_object('gatesClosed',(${closedBusinessGates}),
    'sites',(SELECT count(*) FROM site_data.sites),
    'receipts',(SELECT count(*) FROM site_private.operation_requests WHERE operation='create_site'),
    'liveSessions',(SELECT count(*) FROM auth.sessions),
    'rows',json_agg(json_build_object(
      'slot',e.slot,'uid',e.uid,'sid',e.sid,'siteRequest',e.request_id,'proofId',e.proof_id,
      'siteId',s.site_id,'grantId',s.grant_id,'siteCommit',pg_xact_status(s.site_xid),
      'registerCommit',pg_xact_status(s.register_xid),'grantCommit',pg_xact_status(s.issue_xid),
      'owner',EXISTS(SELECT FROM site_data.sites t JOIN site_data.site_members m ON m.site_id=t.id
        JOIN site_data.site_publications p ON p.site_id=t.id
        WHERE (t.id,t.owner_auth_user_id,t.status,t.draft_revision)=(s.site_id,e.uid,'active',0)
          AND (m.auth_user_id,m.role,m.state)=(e.uid,'owner','active') AND p.state='unpublished'),
      'originalReceipt',EXISTS(SELECT FROM site_private.operation_requests q
        JOIN site_private.site_audit_events a ON (a.site_id,a.operation_id)=(q.site_id,q.id)
        WHERE (q.site_id,q.actor_auth_user_id,q.actor_session_id,q.request_id,q.operation,q.state)=
          (s.site_id,e.uid,e.sid,e.request_id,'create_site','succeeded')
          AND q.result->>'site_id'=s.site_id::text AND a.result='succeeded'),
      'proofBound',EXISTS(SELECT FROM site_private.grant_proofs p JOIN site_private.business_session_grants g ON g.id=s.grant_id
        WHERE (p.proof_id,p.auth_user_id,p.auth_session_id,p.project_ref,p.action,p.key_id)=
          (e.proof_id,e.uid,e.sid,${literal(project)},'issue',${literal(originals.generation)})
          AND p.consumed_at IS NOT NULL AND p.grant_result->>'grant_id'=g.id::text
          AND (g.auth_user_id,g.auth_session_id,g.purpose,g.issuer_version)=
            (e.uid,e.sid,'business','r3-ticket-v1:'||p.key_id)
          AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
    ) ORDER BY e.slot))
  FROM expected e LEFT JOIN s49_bootstrap.scopes s ON (s.run_id,s.owner_uid,s.owner_sid,s.site_request,s.proof_id,s.generation)=
    (${id(originals.runId)},e.uid,e.sid,e.request_id,e.proof_id,${literal(originals.generation)});
  ROLLBACK;`;
}

export function createJ4SourceQualification(options){
  return createSourceQualification(options,false);
}

export function createJ5SourceQualification(options){
  return createSourceQualification(options,true);
}

export function createJ6ASourceQualification(options){
  return createSourceQualification(options,false,true);
}

function createSourceQualification({run,foundation,tools,siteKeys,take,freeze,persist,signal,runInputs,postgrestFunctions,
  developmentBaseline=false,deferHistory=false,recoverySource=false},j5,j6a=false){
  assert.equal(typeof recoverySource,'boolean','J2_C2_SOURCE_SCOPE');
  assert.ok(!recoverySource||j6a&&run.startsWith('j6-c-'),'J2_C2_SOURCE_SCOPE');
  assert.equal(typeof deferHistory,'boolean','J5_SOURCE_HISTORY_MODE');
  assert.ok(j5||j6a||!deferHistory,'J5_SOURCE_HISTORY_MODE');
  assert.ok([take,freeze,persist].every(fn=>typeof fn==='function'),'J4_SOURCE_QUALIFICATION_BUDGET_AND_RECEIPT');
  if(!j5&&!j6a)assert.match(run,/^j4-[a-f0-9]{16}$/,'J4_SOURCE_QUALIFICATION_RUN');
  const withMedia=j6a&&run.startsWith('j6-b-');
  const readerSlot=j6a&&run.startsWith('j6-c-')?'pdf-reader':withMedia?'media-reader':null;
  const pinned=j6a?j6NativeTarget(run):j5?j5NativeTarget(run):undefined;
  const authPort=pinned?.authPort??19442;
  const limits=readerSlot?j6MediaSourceBudget:j5||j6a?j5SourceQualificationBudget:j4SourceQualificationBudget;
  if(j5){
    assert.equal(typeof developmentBaseline,'boolean','J5_SOURCE_SCOPE');
    assert.equal(postgrestFunctions,j5SourcePostgrestFunctions+Number(developmentBaseline),'J5_SOURCE_SCOPE');
    assert.deepEqual(runInputs,j5SourceInputs(run),'J5_SOURCE_ORIGINALS');
  }
  if(j6a){
    assert.equal(typeof developmentBaseline,'boolean','J6_A_SOURCE_SCOPE');
    assert.equal(postgrestFunctions,(withMedia?j6bSourcePostgrestFunctions:j6aSourcePostgrestFunctions)
      +Number(developmentBaseline)+Number(recoverySource),'J6_A_SOURCE_POSTGREST_FUNCTIONS');
    assert.deepEqual(runInputs,j6aSourceInputs(run),'J6_A_SOURCE_ORIGINALS');
  }
  assert.deepEqual(Object.keys(siteKeys).sort(),['alice','bob']);
  assert.ok(Object.values(siteKeys).every(uuid)&&siteKeys.alice!==siteKeys.bob);
  if(runInputs){
    assert.equal(runInputs.run,run,'J4_SOURCE_BOUND_RUN');
    assert.deepEqual(runInputs.siteKeys,siteKeys,'J4_SOURCE_BOUND_SITE_KEYS');
  }
  const {target,identity}=foundation;
  const root='/private/tmp/ecv-'+run;
  assert.equal(target.root,root);
  assert.equal(target.socket,join(root,'pgsock'));
  assert.equal(target.restSocket,join(root,'rest.sock'));
  assert.equal(target.port,pinned?.postgresSocketPort??55474);
  assert.equal(foundation.database,database);
  assert.ok(foundation.closed.pinnedProject&&foundation.closed.zeroRefreshTokens&&foundation.closed.zeroFileBuckets);
  for(const name of ['auth','rest'])checkedFile(tools[name].path,tools[name].sha256);
  const fence=j6a?j6CatalogFence({run,identity}):j5?j5CatalogFence({run,identity}):j4RecoveryFence({run,label:'source',identity});
  const statements=sourceQualificationSql(fence,j5,j6a,readerSlot);
  const used={normal:{},reserve:{}};
  let phase='normal';
  function charge(amounts){
    const limit=limits[phase];
    for(const [key,count] of Object.entries(amounts))
      assert.ok((used[phase][key]??0)+count<=limit[key],'J4_SOURCE_QUALIFICATION_COUNTER_'+key);
    take(amounts);
    for(const [key,count] of Object.entries(amounts))used[phase][key]=(used[phase][key]??0)+count;
  }
  function reserve(){
    phase='reserve';
    freeze();
  }
  function sql(input,{role,mutation=false,extra={}}={}){
    charge({sql:1,...(mutation&&closing?{safetyMutations:1}:{}),...extra});
    return target.queryDatabase(database,input,role).trim();
  }
  const receipt={};
  let auth,accounts,jwks,bridge,originals,deferredOwners,opened=false,attempted=false,closing=false,issued=false;
  const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const common={kid:run+'-source',alg:'ES256',use:'sig'};
  const pub={...keys.publicKey.export({format:'jwk'}),...common};
  const secret={...keys.privateKey.export({format:'jwk'}),...common,key_ops:['sign']};
  const adminToken=()=>{
    const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
    const body=part({alg:'ES256',kid:common.kid,typ:'JWT'})+'.'+part({role:'service_role',exp:Math.floor(Date.now()/1000)+40});
    return body+'.'+sign('sha256',Buffer.from(body),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
  };
  const source={run,rest:tools.rest.path};
  const services=createS49NativeServices({root,output:root,sql:input=>sql(input,{mutation:input.startsWith('ALTER ROLE')}),
    evidence:receipt,signal,countStartupHttp:()=>charge({auth:1}),...(j6a?{j6aSource:source}:j5?{j5Source:source}:{j4Source:source}),catalog:{
      dsn:role=>target.dsn(role,database),
      auth:{binary:tools.auth.path,cwd:root,publicKey:pub,env:{
        PATH:'/usr/bin:/bin',GOTRUE_JWT_SECRET:randomBytes(32).toString('hex'),GOTRUE_JWT_KEYS:JSON.stringify([secret]),
        GOTRUE_JWT_ISSUER:issuer,GOTRUE_JWT_EXP:'1800',GOTRUE_JWT_AUD:'authenticated',
        GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
        GOTRUE_DB_DRIVER:'postgres',DB_NAMESPACE:'auth',DATABASE_URL:target.dsn(authLogin,database),
        GOTRUE_SITE_URL:'http://127.0.0.1:'+authPort,GOTRUE_API_HOST:'127.0.0.1',
        GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',
        GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1',
      }},
    }});
  function inspectOriginals(){
    assert.ok(originals);
    return JSON.parse(sql(observeSourceOriginalKeys(fence,originals),{extra:{keyReads:2}}));
  }
  return {
    async start(){
      assert.ok(!opened&&!closing,'J4_SOURCE_IDENTITY_ALREADY_STARTED');
      signal?.throwIfAborted();
      if(!j5&&!j6a)opened=true;
      sql(statements.openAuth,{mutation:true});
      opened=true;
      const service=await services.start();
      jwks=service.jwks;
      const accountBindings=j6a?{j6aRun:run,j6aAccounts:runInputs.accounts}:
        j5?{j5Run:run,j5Accounts:runInputs.accounts}:{j4Run:run,j4Accounts:runInputs?.accounts};
      auth=createS49AuthWire({origin:service.authOrigin,adminToken,assertListener:service.assertAuthListener,...accountBindings,
        budget:{http(_layer,label,...categories){
          if(issued){
            assert.ok(['user','jwks','logout'].includes(label),'J4_SOURCE_AUTH_AFTER_ISSUANCE');
            take({auth:1});
          }else charge({auth:1,...(categories.includes('passwordLogins')?{logins:1}:{})});
        }}});
      accounts=await auth.createAccounts();
      return {auth,accounts,publicKey:jwks.keys[0]};
    },
    async qualify(runId){
      assert.ok(opened&&!closing&&!attempted&&accounts&&auth,'J4_SOURCE_QUALIFICATION_PHASE');
      attempted=true;
      assert.ok(uuid(runId));
      if(runInputs)assert.equal(runId,runInputs.sourceRunId,'J4_SOURCE_BOUND_NATIVE_RUN');
      const ownerTokens=['alice','bob'].map(slot=>auth.ownerToken(accounts[slot].email));
      assert.ok(ownerTokens.every(Boolean),'J4_SOURCE_OWNER_SESSION_MISSING');
      const workerToken=await auth.workerLogin(accounts.worker);
      const socketPath=await services.startPostgrest(jwks,j5||j6a?postgrestFunctions:28);
      const socket=assertSocketIdentity(socketPath);
      const rpc=async(name,token,args,writing=true)=>{
        assert.ok(scopes.includes(name)&&ownerTokens.includes(token),'J4_SOURCE_QUALIFICATION_RPC');
        assertSocketIdentity(socketPath,socket);
        charge({rpc:1,...(writing?{nativeWrites:1}:{})});
        const reply=await unixRpc(socketPath,name,args,token,'site_api',signal);
        return {status:reply.status,value:reply.body};
      };
      const probe={input:{schema_version:1,request_id:siteKeys.alice,slug:'s49-acceptance-alice',default_locale:'en'}};
      assert.equal((await rpc('create_site',ownerTokens[0],probe,false)).status,403,'J4_SOURCE_CLOSED_SITE_RPC');
      sql(statements.openBootstrap,{mutation:true});
      bridge=prepareGrantBootstrap(input=>sql(input),j6a?{j6aTarget:{run,identity}}:j5?{j5Target:{run,identity}}:{j4Target:{run,identity}});
      const witness=Object.fromEntries(Object.entries({...statements,bridgeInstall:bridge.install,bridgeClose:bridge.closeOperations,
        bridgeReadPhase:bridge.readPhase}).map(([name,body])=>[name,sha256(body)]));
      await persist({sqlSHA:witness});
      try{
        sql(bridge.install,{mutation:true});
        const qualifier=nativeQualification({jwk:jwks.keys[0],readUser:token=>auth.readUser(token),
          ...(j6a?{j6aRun:run}:j5?{j5Run:run}:{j4Run:run}),
          sql:(input,role)=>sql(input,{role,mutation:true,extra:role===registrar?{nativeWrites:1}:{}}),rpc,
          admitGrant:()=>charge({grants:1}),admitGeneration:()=>charge({generations:1}),
          async observeOriginals(value){await persist({originals:value});originals=value;},
        });
        const qualified=await qualifier.issue({ownerTokens,workerToken,runId,siteKeys,proofIds:runInputs?.sourceProofIds});
        qualifier.closeRegistrar();
        let mediaReader;
        if(readerSlot){
          const {uid,token}=await auth.loginMediaReader();
          const claims=verifyGoTrueClaims(token,jwks.keys[0]);
          assert.ok(uid===runInputs.accounts[readerSlot].uid&&claims.sub===uid&&uuid(claims.session_id)&&claims.iss===issuer&&
            claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false,'J6_B_MEDIA_SESSION');
          mediaReader={uid,sid:claims.session_id,token};
        }
        const observed=inspectOriginals();
        assert.equal(observed.gatesClosed,true);
        assert.deepEqual([observed.sites,observed.receipts,observed.liveSessions],[2,2,readerSlot?4:3]);
        for(const [index,row] of observed.rows.entries()){
          const owner=qualified.owners[index];
          for(const key of ['uid','sid','siteRequest','proofId','siteId','grantId'])assert.equal(row[key],owner[key]);
          assert.deepEqual([row.siteCommit,row.registerCommit,row.grantCommit],Array(3).fill('committed'));
          assert.ok(row.owner&&row.originalReceipt&&row.proofBound,'J4_SOURCE_ORIGINAL_PROOF');
        }
        sql(bridge.closeOperations,{mutation:true});
        assert.equal(sql(bridge.readPhase),'original','J4_SOURCE_BRIDGE_RESTORED');
        bridge=undefined;
        sql(statements.closeBootstrap,{mutation:true});
        assert.equal((await rpc('create_site',ownerTokens[0],probe,false)).status,403,'J4_SOURCE_RETIRED_SITE_RPC');
        if(j5&&!deferHistory){
          charge({historyGrants:2});
          receipt.history=issueJ5HistoryGrants(sql,fence,qualified.owners);
        }
        if((j5||j6a)&&deferHistory)deferredOwners=qualified.owners;
        await persist({observed,services:receipt});
        issued=true;
        return {...qualified,ownerTokens,workerToken,socketPath,observation:observed,
          ...(withMedia?{mediaReader}:readerSlot?{pdfReader:mediaReader}:{})};
      }catch(error){
        reserve();
        let observation;
        if(originals){try{observation=inspectOriginals();}catch{/* The missing evidence remains UNKNOWN. */}}
        await persist({qualificationFailure:{state:originals?'UNKNOWN':'STOP',code:error.code??error.name,observation}});
        throw error;
      }
    },
    armHistory(){
      assert.ok((j5||j6a)&&deferHistory&&issued&&!closing&&deferredOwners&&!receipt.history,'J5_SOURCE_HISTORY_NOT_ADMITTED');
      charge({historyGrants:2});
      receipt.history=issueJ5HistoryGrants(sql,fence,deferredOwners,j5||readerSlot?originals.runId:undefined);
      deferredOwners=undefined;
      return persist({historyArmed:receipt.history});
    },
    async reloadJ6Release(){
      assert.ok(j6a&&issued&&!closing,'J6_A_RELEASE_SCHEMA_PHASE');
      const functions=j6aReleasePostgrestFunctions+Number(readerSlot!==null)+Number(developmentBaseline)+Number(recoverySource);
      await services.reloadSchema(functions);
      await persist({releaseSchemaFunctions:functions});
    },
    async retireJ6DraftHistory(){
      assert.ok(j6a&&issued&&!closing&&receipt.history?.length===2,'J6_A_HISTORY_PHASE');
      const tuples=receipt.history.map(row=>'('+[row.site_id,row.owner_uid,row.owner_sid,row.business_grant_id].map(id).join(',')+')').join(',');
      sql(`BEGIN;
        ${fence}
        SELECT pg_advisory_xact_lock(3303,5);
        DO $history$ BEGIN
          IF NOT (${closedJ6AGates}) OR EXISTS(SELECT FROM s49_text_bridge.windows)
          THEN RAISE insufficient_privilege; END IF;
        END $history$;
        UPDATE site_private.s410_history_grants SET revoked_at=clock_timestamp()
          WHERE (site_id,owner_uid,owner_sid,business_grant_id) IN (${tuples}) AND revoked_at IS NULL;
        COMMIT;`,{mutation:true});
      assert.equal(sql(`BEGIN READ ONLY;
        ${fence}
        SELECT NOT EXISTS(SELECT FROM site_private.s410_history_grants WHERE revoked_at IS NULL);
        ROLLBACK;`),'t');
      await persist({historyRetired:true});
    },
    async close(){
      closing=true;
      reserve();
      try{
        assert.ok(await services.close(),'J4_SOURCE_QUALIFICATION_PROCESSES');
      }finally{
        auth?.clear();
        if(opened){
          try{
            if(bridge){
              const phase=sql(bridge.readPhase);
              if(phase==='patched')sql(bridge.closeOperations,{mutation:true});
              else assert.equal(phase,'original','J4_SOURCE_BRIDGE_DRIFT');
            }
          }finally{
            try{sql(statements.closeBootstrap,{mutation:true});}
            finally{sql(statements.closeIdentity,{mutation:true});}
          }
        }
      }
      const observed=JSON.parse(sql(statements.observeClosed));
      assert.deepEqual(observed,{gatesClosed:true,grants:0,generations:0,scopes:0,contexts:0,executables:0,logins:0,
        sessions:0,refreshTokens:0,clients:0,...(j5||j6a?{historyGrants:0}:{})},'NATIVE_SOURCE_QUALIFICATION_RETIREMENT');
      await persist({closed:observed,closedServices:receipt.closedNativeServices,qualificationUsage:structuredClone(used)});
      return observed;
    },
  };
}

function issueJ5HistoryGrants(sql,fence,owners,retiredFileRun){
  const tuples=owners.map(owner=>'('+[owner.siteId,owner.uid,owner.sid,owner.grantId].map(id).join(',')+')').join(',');
  const evidence=JSON.parse(sql(`BEGIN;
    ${fence}
    SELECT pg_advisory_xact_lock(3303,5);
    DO $history$
    DECLARE issued integer;
    BEGIN
      IF NOT (${closedJ5Gates}) OR EXISTS(SELECT FROM site_private.s410_history_grants)
        ${retiredFileRun?`OR NOT EXISTS(SELECT FROM site_private.s49_native_runs WHERE id=${id(retiredFileRun)} AND closed_at IS NOT NULL)
          OR EXISTS(SELECT FROM site_private.s49_native_permits WHERE revoked_at IS NULL)
          OR EXISTS(SELECT FROM pg_stat_activity WHERE usename IN ('supabase_storage_admin','ecv_s49_verifier_login','ecv_s49_witness_login'))`:''}
      THEN RAISE EXCEPTION 'J5_HISTORY_REQUIRES_CLOSED_SCOPE' USING ERRCODE='42501'; END IF;
      WITH owners(site_id,uid,sid,grant_id) AS (VALUES ${tuples}), clock(at) AS (SELECT clock_timestamp())
      INSERT INTO site_private.s410_history_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
      SELECT o.site_id,o.uid,o.sid,o.grant_id,clock.at,clock.at+interval '5 minutes'
      FROM owners o CROSS JOIN clock
      JOIN site_private.business_session_grants g ON (g.id,g.auth_user_id,g.auth_session_id)=(o.grant_id,o.uid,o.sid)
      JOIN auth.sessions s ON (s.id,s.user_id)=(o.sid,o.uid)
      JOIN site_data.sites d ON (d.id,d.owner_auth_user_id)=(o.site_id,o.uid)
      WHERE g.purpose='business' AND g.revoked_at IS NULL
        AND least(s.not_after,g.expires_at,g.absolute_expires_at)>clock.at+interval '5 minutes';
      GET DIAGNOSTICS issued=ROW_COUNT;
      IF issued<>2 THEN RAISE EXCEPTION 'J5_HISTORY_SCOPE_NOT_LIVE' USING ERRCODE='42501'; END IF;
    END $history$;
    SELECT json_agg(json_build_object('site_id',site_id,'owner_uid',owner_uid,'owner_sid',owner_sid,
      'business_grant_id',business_grant_id) ORDER BY site_id) FROM site_private.s410_history_grants;
    COMMIT;`,{mutation:true}));
  assert.deepEqual(evidence,owners.map(owner=>({site_id:owner.siteId,owner_uid:owner.uid,owner_sid:owner.sid,
    business_grant_id:owner.grantId})).sort((a,b)=>a.site_id.localeCompare(b.site_id)),'J5_SPECIALTY_HISTORY_GRANTS');
  return evidence;
}
