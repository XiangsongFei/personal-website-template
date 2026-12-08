import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {existsSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {uuid} from '../../lib/business/protocol.mjs';
import {checkedFile,sha256} from '../j1-a/inputs.mjs';
import {apiLogin,authLogin,issuer,literal} from '../j1-a/sql.mjs';
import {assertListenerOwner,assertSocketIdentity,child,portClosed,stopChild,waitForRest} from '../j1-a/target.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {localSocketClosed} from '../s49/native-services.mjs';
import {j4RecoveryFence} from './catalog-recovery.mjs';
import {nativeFileBackendRoot} from './file-backup.mjs';

const database='ecv_s49_r02';
const catalog='site_api.j4_restored_catalog()';
const databaseRoles=[authLogin,apiLogin];
const runtimeRoles=databaseRoles.map(literal).join(',');
const jwt=/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/;

export function j4RestoreIdentitySql({run,identity,owners}){
  const fence=j4RecoveryFence({run,label:'restore',identity});
  assert.equal(owners.length,2,'J4_RESTORE_IDENTITY_OWNER_COUNT');
  assert.deepEqual(owners.map(owner=>owner.email).sort(),['alice','bob'].map(name=>run+'-'+name+'@example.invalid'),
    'J4_RESTORE_IDENTITY_ACCOUNTS');
  assert.ok(owners.every(owner=>uuid(owner.uid))&&owners[0].uid!==owners[1].uid,'J4_RESTORE_IDENTITY_OWNER_BINDING');
  const ownerRows=owners.map(owner=>'('+literal(owner.uid)+'::uuid,'+literal(owner.email)+'::text)').join(',');
  const transaction=body=>'BEGIN;\n'+fence+'\n'+body+'\nCOMMIT;';
  const noActiveAuthority=`
    NOT EXISTS(SELECT FROM site_private.business_session_grants WHERE revoked_at IS NULL)
    AND NOT EXISTS(SELECT FROM site_private.proof_generations WHERE revoked_at IS NULL)
    AND to_regnamespace('j4_restore_read') IS NULL AND to_regprocedure('${catalog}') IS NULL
    AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace=to_regnamespace('site_api')
      AND has_function_privilege('authenticated',oid,'EXECUTE'))`;
  const closed=`
    EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready)
    AND EXISTS(SELECT FROM site_private.s49_asset_runtime WHERE singleton AND NOT enabled)
    AND EXISTS(SELECT FROM site_private.text_publication_runtime
      WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)`;
  const inertRole=role=>`EXISTS(SELECT FROM pg_roles WHERE rolname='${role}'
    AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole
    AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit)`;
  return {
    openAuth:transaction(`DO $auth$ BEGIN
      IF NOT (${closed}) OR NOT (${noActiveAuthority}) OR NOT (${inertRole(authLogin)})
        OR NOT (${inertRole(apiLogin)}) OR EXISTS(SELECT FROM auth.sessions)
        OR (SELECT count(*) FROM (VALUES ${ownerRows}) o(uid,email) JOIN auth.users u ON (u.id,u.email)=(o.uid,o.email)
          WHERE u.email_confirmed_at IS NOT NULL AND NOT u.is_anonymous
          AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))<>2
        OR EXISTS(SELECT FROM auth.refresh_tokens)
        OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND backend_type='client backend' AND pid<>pg_backend_pid())
      THEN RAISE EXCEPTION 'J4_RESTORE_IDENTITY_NOT_CLOSED' USING ERRCODE='42501'; END IF;
    END $auth$;
    ALTER ROLE ${authLogin} LOGIN PASSWORD NULL;`),
    openRest:transaction(`DO $rest$ BEGIN
      IF NOT (${closed}) OR NOT (${inertRole(apiLogin)})
        OR to_regnamespace('j4_restore_read') IS NULL OR to_regprocedure('${catalog}') IS NULL
        OR NOT has_function_privilege('authenticated',to_regprocedure('${catalog}'),'EXECUTE')
        OR NOT has_schema_privilege('authenticated','site_api','USAGE')
        OR (SELECT count(*) FROM pg_proc WHERE pronamespace='site_api'::regnamespace
          AND has_function_privilege('authenticated',oid,'EXECUTE'))<>1
      THEN RAISE EXCEPTION 'J4_RESTORE_CATALOG_NOT_QUALIFIED' USING ERRCODE='42501'; END IF;
    END $rest$;
    ALTER ROLE ${apiLogin} LOGIN PASSWORD NULL;`),
    closeLogins:transaction(`ALTER ROLE ${authLogin} NOLOGIN PASSWORD NULL;
      ALTER ROLE ${apiLogin} NOLOGIN PASSWORD NULL;`),
    clearSessions:transaction(`DO $clean$ BEGIN
      IF NOT (${closed}) OR NOT (${noActiveAuthority}) OR NOT (${inertRole(authLogin)})
        OR NOT (${inertRole(apiLogin)})
        OR EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND backend_type='client backend' AND pid<>pg_backend_pid())
      THEN RAISE EXCEPTION 'J4_RESTORE_IDENTITY_NOT_DRAINED' USING ERRCODE='42501'; END IF;
    END $clean$;
    DELETE FROM auth.refresh_tokens;
    DELETE FROM auth.sessions;`),
    observeClosed:`BEGIN READ ONLY;
    ${fence}
    SELECT json_build_object(
      'gatesClosed',(${closed}),'authorityClosed',(${noActiveAuthority}),
      'logins',(SELECT count(*) FROM pg_roles WHERE rolname IN (${runtimeRoles}) AND rolcanlogin),
      'sessions',(SELECT count(*) FROM auth.sessions),'refreshTokens',(SELECT count(*) FROM auth.refresh_tokens),
      'clients',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
         AND backend_type='client backend' AND pid<>pg_backend_pid()));
    ROLLBACK;`,
  };
}

// Prepare only the restored target's real GoTrue and PostgREST. The caller
// installs and closes the independent read window and manages Stock Storage.
export function createJ4RestoreIdentity({run,identity,target,tools,owners,take,signal}){
  assert.match(run,/^j4-[0-9a-f]{16}$/,'J4_RESTORE_IDENTITY_RUN');
  const root=nativeFileBackendRoot(run)+'-restore';
  assert.equal(target.root,root,'J4_RESTORE_IDENTITY_ROOT');
  assert.equal(target.socket,join(root,'pgsock'),'J4_RESTORE_IDENTITY_SOCKET');
  assert.equal(target.restSocket,join(root,'rest.sock'),'J4_RESTORE_IDENTITY_REST');
  assert.equal(target.port,55474,'J4_RESTORE_IDENTITY_DB_PORT');
  const dsn=role=>`postgresql://${role}@localhost:55474/${database}?host=${encodeURIComponent(target.socket)}&sslmode=disable`;
  for(const role of databaseRoles)assert.equal(target.dsn(role,database),dsn(role),'J4_RESTORE_IDENTITY_DSN');
  for(const kind of ['auth','rest'])checkedFile(tools[kind].path,tools[kind].sha256);
  const boundOwners=new Map(owners.map(owner=>[owner.email,owner]));
  assert.ok(owners.every(owner=>typeof owner.password==='string'&&owner.password.length>=20),'J4_RESTORE_IDENTITY_FIXTURE_PASSWORD');
  const statements=j4RestoreIdentitySql({run,identity,owners});
  const sql=(name,closing=false)=>{
    take({sql:1,...(closing?{safetyMutations:1}:{})});
    return target.queryDatabase(database,statements[name]).trim();
  };
  const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const kid=run+'-restore';
  const common={kid,alg:'ES256',use:'sig'};
  const publicJwk={...keys.publicKey.export({format:'jwk'}),...common};
  const authJwk={...keys.privateKey.export({format:'jwk'}),...common,key_ops:['sign']};
  const jwks={keys:[publicJwk]};
  const port=19442;
  const origin='http://127.0.0.1:'+port;
  const publishableKey='sb_publishable_'+randomBytes(24).toString('hex');
  const passwordAttempts=new Set(),issued=new Map(),sessions=new Map();
  let auth,rest,restIdentity,available=false,authLoginOpened=false,shutdown=false;

  async function authRequest(path,{method='GET',token,body,login=false}={}){
    signal?.throwIfAborted();
    assert.ok(!shutdown&&auth,'J4_RESTORE_IDENTITY_UNAVAILABLE');
    assertListenerOwner(auth,port);
    take({auth:1,...(login?{logins:1}:{})});
    return fetch(origin+path,{method,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000),
      headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
  }

  async function user(token){
    assert.ok(issued.has(token),'J4_RESTORE_UNKNOWN_TOKEN');
    return authRequest('/user',{token});
  }

  return {
    publishableKey,
    statements:Object.fromEntries(Object.entries(statements).map(([name,body])=>[name,sha256(body)])),
    async start(){
      assert.ok(!auth&&!shutdown,'J4_RESTORE_IDENTITY_STARTED');
      assert.ok(await portClosed(port),'J4_RESTORE_AUTH_LISTENER_BUSY');
      signal?.throwIfAborted();
      authLoginOpened=true;
      sql('openAuth');
      auth=await child(tools.auth,root,['serve'],{
        GOTRUE_JWT_SECRET:randomBytes(32).toString('hex'),GOTRUE_JWT_KEYS:JSON.stringify([authJwk]),
        GOTRUE_JWT_ISSUER:issuer,GOTRUE_JWT_EXP:'300',GOTRUE_JWT_AUD:'authenticated',
        GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
        GOTRUE_DB_DRIVER:'postgres',DB_NAMESPACE:'auth',DATABASE_URL:dsn(authLogin),
        API_EXTERNAL_URL:origin,GOTRUE_SITE_URL:origin,GOTRUE_API_HOST:'127.0.0.1',PORT:String(port),
        GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',
        GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1',
      },'gotrue');
      for(let attempt=0;attempt<8;attempt++){
        signal?.throwIfAborted();
        assert.ok(auth.exitCode===null&&auth.signalCode===null,'J4_RESTORE_AUTH_EXITED');
        try{assertListenerOwner(auth,port);available=true;break;}
        catch(error){
          if(error.message!=='J1_A_AUTH_LISTENER_OWNER')throw error;
          await wait(100,undefined,{signal});
        }
      }
      assert.ok(available,'J4_RESTORE_AUTH_NOT_READY');
      const health=await authRequest('/health');
      assert.equal(health.status,200,'J4_RESTORE_AUTH_HEALTH');
      assert.equal((await health.json()).version,'v2.198.0','J4_RESTORE_AUTH_VERSION');
      const keysReply=await authRequest('/.well-known/jwks.json');
      assert.equal(keysReply.status,200,'J4_RESTORE_AUTH_JWKS');
      const observed=await keysReply.json();
      assert.equal(observed.keys.length,1,'J4_RESTORE_AUTH_KEY_COUNT');
      for(const key of ['kty','crv','x','y','kid','alg'])assert.equal(observed.keys[0][key],publicJwk[key]);
      assert.equal(observed.keys[0].d,undefined,'J4_RESTORE_AUTH_PRIVATE_KEY');
      return jwks;
    },
    async startCatalog(){
      assert.ok(available&&!rest&&!shutdown,'J4_RESTORE_CATALOG_START');
      sql('openRest');
      rest=await child(tools.rest,root,[],{
        PGRST_DB_URI:dsn(apiLogin),PGRST_DB_SCHEMAS:'site_api',PGRST_DB_CONFIG:'false',
        PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'1',PGRST_OPENAPI_MODE:'disabled',
        PGRST_JWT_AUD:'authenticated',PGRST_JWT_SECRET:JSON.stringify(jwks),
        PGRST_SERVER_UNIX_SOCKET:target.restSocket,PGRST_SERVER_UNIX_SOCKET_MODE:'600',PGRST_LOG_LEVEL:'info',
      },'rest');
      restIdentity=await waitForRest(rest,target.restSocket);
      for(let attempt=0;attempt<30;attempt++){
        signal?.throwIfAborted();
        assert.ok(rest.exitCode===null&&rest.signalCode===null,'J4_RESTORE_CATALOG_EXITED');
        if(/Schema cache loaded [0-9]+ Relations?/i.test(readFileSync(join(root,'rest.log'),'utf8')))return restIdentity;
        await wait(75,undefined,{signal});
      }
      throw Error('J4_RESTORE_CATALOG_CACHE_NOT_READY');
    },
    auth:{
      getClaims:async token=>({data:{claims:issued.has(token)?verifyGoTrueClaims(token,publicJwk):null}}),
      async getUser(token){
        const reply=await user(token);
        if(reply.ok)return {data:{user:await reply.json()}};
        await reply.body?.cancel();
        return {error:{status:reply.status}};
      },
    },
    async fromWorker(request){
      assert.ok(available&&!shutdown,'J4_RESTORE_AUTH_UNAVAILABLE');
      const url=new URL(request.url);
      assert.ok(url.origin===new URL(issuer).origin&&url.pathname.startsWith('/auth/v1/')
        &&request.headers.get('apikey')===publishableKey,'J4_RESTORE_AUTH_BOUNDARY');
      const path=url.pathname.slice('/auth/v1'.length)+url.search;
      if(request.method==='POST'&&path==='/token?grant_type=password'){
        const {email,password}=await request.json();
        const owner=boundOwners.get(email);
        assert.ok(owner&&owner.password===password&&!passwordAttempts.has(email),'J4_RESTORE_LOGIN_SLOT');
        passwordAttempts.add(email);
        const reply=await authRequest(path,{method:'POST',body:{email,password},login:true});
        if(reply.ok){
          const value=await reply.clone().json();
          const token=value.access_token;
          assert.match(token,jwt);
          const claims=verifyGoTrueClaims(token,publicJwk);
          assert.ok(value.user.id===owner.uid&&claims.sub===owner.uid&&uuid(claims.session_id)&&claims.iss===issuer
            &&claims.aud==='authenticated'&&claims.role==='authenticated'&&claims.is_anonymous===false
            &&claims.amr?.some(entry=>entry.method==='password')&&claims.exp>Date.now()/1000,'J4_RESTORE_LOGIN_CLAIMS');
          const session={uid:owner.uid,sid:claims.session_id,expiresAt:claims.exp};
          sessions.set(email,session);
          issued.set(token,session);
        }
        return reply;
      }
      if(request.method==='GET'&&path==='/.well-known/jwks.json')return authRequest(path);
      const token=request.headers.get('authorization')?.slice('Bearer '.length);
      assert.ok(jwt.test(token??'')&&request.headers.get('authorization')==='Bearer '+token&&issued.has(token),
        'J4_RESTORE_AUTH_TOKEN_BOUNDARY');
      if(request.method==='GET'&&path==='/user')return user(token);
      assert.ok(request.method==='POST'&&path==='/logout?scope=local','J4_RESTORE_AUTH_ROUTE');
      return authRequest(path,{token,method:'POST'});
    },
    session(email){
      const result=sessions.get(email);
      return result&&{...result};
    },
    async close(){
      shutdown=true;
      let stopped=false;
      try{
        const exits=await Promise.allSettled([stopChild(rest),stopChild(auth)]);
        assert.ok(exits.every(result=>result.status==='fulfilled'),'J4_RESTORE_IDENTITY_PROCESS_SURVIVED');
        if(existsSync(target.restSocket)){
          assert.ok(restIdentity,'J4_RESTORE_CATALOG_SOCKET_UNBOUND');
          assertSocketIdentity(target.restSocket,restIdentity);
          assert.ok(await localSocketClosed({path:target.restSocket}),'J4_RESTORE_CATALOG_SOCKET_ACTIVE');
          assertSocketIdentity(target.restSocket,restIdentity);
          unlinkSync(target.restSocket);
        }
        stopped=await portClosed(port);
      }finally{
        issued.clear();
        sessions.clear();
        boundOwners.clear();
        if(authLoginOpened)sql('closeLogins',true);
      }
      assert.ok(stopped,'J4_RESTORE_IDENTITY_LISTENER_SURVIVED');
      if(authLoginOpened)sql('clearSessions',true);
      const observed=JSON.parse(sql('observeClosed'));
      assert.deepEqual(observed,{gatesClosed:true,authorityClosed:true,logins:0,sessions:0,refreshTokens:0,clients:0},
        'J4_RESTORE_IDENTITY_CLOSED');
      return {processesExited:true,socketsClosed:true,...observed};
    },
  };
}
