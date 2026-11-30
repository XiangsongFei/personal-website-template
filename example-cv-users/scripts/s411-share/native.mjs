import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {createStandalonePdfShareAdapters} from '../../lib/pdf-share/adapter.node.mjs';
import {ownerSharePath,shareFingerprint} from '../../lib/pdf-share/contract.ts';
import {uuid} from '../../lib/business/protocol.mjs';
import {openS49DatabaseTransport} from '../s49/local-database.node.mjs';
import {verifyGoTrueClaims} from '../s49/native-qualification.mjs';
import {createS49ShareCheckRpc} from '../s49/native-wire.mjs';
import {s49Issuer} from '../s49/grant-bootstrap.mjs';
import {serverUtcSql,waitForServerExpiry} from './clock.mjs';
import {tokenHits} from './response-audit.mjs';

function qid(id){
  assert.ok(uuid(id),'Expected an isolated test UUID');
  return "'"+id+"'::uuid";
}
const pause=(milliseconds,signal)=>wait(milliseconds,undefined,{signal});
const safelyObservedStatus=response=>({status:response.status,noStore:/\bno-store\b/.test(response.headers['cache-control']??'')});

export function createNativeShareTransport({stack,budget,scope,save}){
  const {socketPath,pgSocket,endpoint,source,database,output,cleanupTasks,label,sql}=stack;
  const wire=[],rpc=createS49ShareCheckRpc({socketPath,budget,observed:item=>wire.push(item)});
  const originals=new Map(),commands=[];
  let adapters,dropKey,delay;
  cleanupTasks.push(()=>{save('shareNativeWire',wire);save('dispatchedShareOriginals',[...originals.values()]);});
  function forward(select){
    return request=>adapters?.[select](request)??new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  }
  const workerShare={
    async owner(request){
      const url=new URL(request.url);
      if(request.method==='POST'&&url.pathname===ownerSharePath){
        const command=await request.clone().json();
        assert.ok(command.action==='create'||command.action==='revoke');
        budget.take(command.action==='create'?'shareCreates':'shareRevokes');
        const headers=request.headers.get('authorization');
        const token=headers?.slice('Bearer '.length);
        const identity=verifyGoTrueClaims(token,stack.jwks.keys[0]);
        const entry={key:command.key,uid:identity.sub,fingerprint:await shareFingerprint(command),state:'dispatched'};
        originals.set(entry.key,entry);
        const response=await forward('owner')(request);
        entry.http=response.status;
        if(command.key===dropKey&&response.ok){
          dropKey=undefined;
          entry.state='response-withheld';
          await response.body?.cancel();
          return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
        }
        entry.state=response.status<500?'determinate':'possibly-committed';
        commands.push({command,status:response.status,cache:response.headers.get('cache-control'),
          payload:response.ok?await response.clone().json():null});
        return response;
      }
      if(request.method==='POST'&&url.pathname===ownerSharePath+'/receipt'){
        budget.take('originalKeyReads');
        const query=await request.clone().json();
        const response=await forward('owner')(request);
        if(response.ok){
          const original=originals.get(query.key);
          const observed=await response.clone().json();
          if(original?.fingerprint===query.fingerprint&&['committed','abandoned'].includes(observed.state))
            original.state='determinate';
        }
        return response;
      }
      return forward('owner')(request);
    },
    reader:forward('reader'),
    async history(request){
      const url=new URL(request.url),token=request.headers.get('authorization')?.slice('Bearer '.length);
      assert.equal(url.origin,'https://users.history.example.invalid');
      assert.equal(url.pathname,'/rpc/s410_read_history');
      const result=await rpc('s410_read_history',token,await request.json());
      return Response.json(result.value,{status:result.status});
    },
  };
  async function bind(stage){
    const {uid,token}=await stage.auth.loginShareReader();
    const claims=verifyGoTrueClaims(token,stack.jwks.keys[0]);
    const user=await stage.auth.readUser(token);
    assert.equal(user.id,uid);
    assert.deepEqual([claims.sub,claims.iss,claims.role,claims.aud,claims.is_anonymous],
      [uid,s49Issuer,'authenticated','authenticated',false]);
    const reader={uid,sid:claims.session_id,withCredential:callback=>callback(token)};
    assert.ok(uuid(reader.sid));
    scope.change(`UPDATE auth.sessions SET not_after=least(coalesce(not_after,created_at+interval '25 minutes'),
      created_at+interval '25 minutes') WHERE (user_id,id)=(${qid(uid)},${qid(reader.sid)});`);
    scope.open({reader,runId:stage.runId});
    const log=sql("SELECT pg_current_logfile('jsonlog');");
    assert.match(log,/^log\/postgresql-[0-9_-]+[.]json$/);
    const db=openS49DatabaseTransport({socketDirectory:pgSocket,port:5432,storageSource:source,share:true,
      admitObservation:()=>budget.take('independentSqlObservations')});
    cleanupTasks.push(()=>db.close());
    adapters=createStandalonePdfShareAdapters({
      socketPath,storageOrigin:endpoint,publishableKey:stage.auth.publishableKey,storageLog:join(output,'storage.log'),
      postgresLog:join(database,log),tenant:label,readOnlyQuery:db.readOnlyQuery,queryAsShareReader:db.queryAsShareReader,
      credential:reader,
      admitOwnerRpc(name){
        assert.equal(name,'s411_share_owner');
        budget.http('postgrest',name);
      },
      observeOwnerRpc:event=>wire.push(event),
      async sendStorageRequest(target,options){
        const url=new URL(target);
        assert.equal(url.origin,endpoint);
        assert.equal(options.method,'GET');
        assert.equal(options.redirect,'error');
        assert.match(url.pathname,/^\/object\/authenticated\/users-site-assets-private\/[a-f0-9-]+\/[a-f0-9-]+\/[a-f0-9-]+[.]pdf$/);
        assert.ok(uuid(url.searchParams.get('versionId')));
        budget.http('storage','share_versioned_get','storageOwnerReadsAndVerifierReads');
        const response=await fetch(target,options);
        const trace=new Headers(options.headers).get('sb-request-id');
        wire.push({route:'share_versioned_get',status:response.status,trace,version:url.searchParams.get('versionId')});
        if(delay){
          const current=delay;
          delay=undefined;
          current.arrived();
          await current.release;
        }
        return response;
      },
    });
    return {reader,originals,rpc,commands,
      loseResponse(key){assert.ok(!dropKey);dropKey=key;},
      async holdRead(start){
        let arrived,release;
        const passage=new Promise(resolve=>{arrived=resolve;});
        const held=new Promise(resolve=>{release=resolve;});
        delay={arrived,release:held};
        cleanupTasks.push(release);
        const reading=start();
        reading.catch(()=>{});
        try{
          await Promise.race([passage,reading.then(()=>{throw Error('SHARE_READ_DID_NOT_REACH_NATIVE_IO');})]);
          return {reading,release};
        }catch(error){release();throw error;}
      }};
  }
  return {workerShare,bind};
}

export function createNativeShareProbe({stack,stage,budget,scope,transport,save,workerLog}){
  const {sql,pgSocket,source,signal,endpoint,output,database}=stack;
  const {observe,change}=scope;
  const names=['alice','bob'];
  const actors=Object.fromEntries(names.map((name,index)=>[name,stage.qualification.owners[index]]));
  const tokens=Object.fromEntries(names.map((name,index)=>[name,stage.ownerTokens[index]]));
  const actor=name=>actors[name]??assert.fail('Unknown isolated Owner');
  const serverUtc=()=>observe(serverUtcSql);
  const awaitExpiry=at=>waitForServerExpiry(at,{observe,signal});
  function share(name,key){
    const owner=actor(name);
    const row=observe(`SELECT coalesce((SELECT row_to_json(row) FROM (
    SELECT r.request_id AS key,r.share_id AS "shareId",r.action,r.changed,r.fingerprint,
      a.asset_id AS asset,a.object_version AS "objectVersion",a.native_version AS version,a.token_digest AS digest,
      a.file_sha256 AS "fileSha256",a.created_at AS "createdAt",a.expires_at AS "expiresAt",r.occurred_at AS "occurredAt",
      to_char(a.revoked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "revokedAt",
      r.owner_uid AS uid,r.owner_sid AS sid,r.grant_id AS grant,'${name}' AS actor
    FROM site_private.pdf_share_receipts r LEFT JOIN site_private.pdf_shares a ON (a.site_id,a.id)=(r.site_id,r.share_id)
    WHERE r.site_id=${qid(owner.siteId)} AND r.request_id=${qid(key)}) row),'null'::json);`);
    if(row)assert.deepEqual([row.uid,row.sid,row.grant],[owner.uid,owner.sid,owner.grantId]);
    return row;
  }
  const reference=name=>observe(`SELECT coalesce((SELECT json_build_object('asset',asset_id,'revision',revision)
    FROM site_private.s49_file_revisions WHERE site_id=${qid(actor(name).siteId)} AND slot='pdf-en'
    ORDER BY revision DESC LIMIT 1),'null'::json);`);
  const counters=()=>observe(`SELECT json_build_object(
     'links',(SELECT count(*) FROM site_private.pdf_shares),
     'shareEvents',(SELECT count(*) FROM site_private.pdf_share_receipts WHERE changed),
     'published',(SELECT count(*) FROM site_data.site_publications WHERE state<>'unpublished'),
     'snapshots',(SELECT count(*) FROM site_data.published_snapshots),
     'fileRefs',(SELECT count(*) FROM site_private.s49_file_revisions));`);
  function expiry(shareId){
    return observe(`SELECT json_build_object(
      'zone',current_setting('TimeZone'),'type',pg_typeof(s.expires_at)::text,
      'nowUs',(extract(epoch FROM w.at)*1000000)::bigint::text,
      'expiresUs',(extract(epoch FROM s.expires_at)*1000000)::bigint::text,
      'at',to_char(w.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'expiresAt',to_char(s.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'revoked',s.revoked_at IS NOT NULL,'readerOpen',cfg.reader_enabled,'ownerOpen',cfg.owner_enabled)
      FROM site_private.pdf_shares s CROSS JOIN site_private.pdf_share_runtime cfg
      CROSS JOIN (SELECT clock_timestamp() AS at) w WHERE s.id=${qid(shareId)} AND cfg.singleton;`);
  }
  function historyAudit(){
    return observe(`SELECT coalesce(json_agg(json_build_object('key',r.request_id,'site',r.site_id,
      'actor',r.owner_uid,'action',r.action,'shareId',r.share_id,'occurredAt',r.occurred_at) ORDER BY r.request_id),'[]'::json)
      FROM site_private.pdf_share_receipts r WHERE r.changed;`);
  }
  async function concurrent(name,send){
    const {Client}=createRequire(join(source,'package.json'))('pg');
    const client=new Client({host:pgSocket,port:5432,user:'supabase_admin',database:'ecv_s49_r02',
      ssl:false,application_name:'s411-share-lock-observer',connectionTimeoutMillis:2000,statement_timeout:4000});
    await client.connect();
    let responses;
    try{
      budget.take('independentSqlObservations');
      const {rows:[binding]}=await client.query(`SELECT current_database() AS db,session_user AS login,inet_server_addr() IS NULL AS unix,
        current_setting('listen_addresses')='' AS tcp_closed;`);
      assert.deepEqual(binding,{db:'ecv_s49_r02',login:'supabase_admin',unix:true,tcp_closed:true});
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('pdf-share:'||$1::text,0))",[actor(name).siteId]);
      responses=Promise.allSettled([send(),send()]);
      let pending=0;
      for(let i=0;i<6&&pending<2;i++){
        await pause(180,signal);
        pending=observe(`SELECT to_json(count(*)) FROM pg_stat_activity WHERE usename='ecv_s3_internal_api_login'
          AND wait_event_type='Lock' AND state='active' AND query LIKE '%s411_share_owner%';`);
      }
      assert.equal(pending,2,'two PostgREST transactions overlap');
      save('concurrency',{waitingNativeTransactions:pending});
    }finally{
      try{await client.query('ROLLBACK');}finally{await client.end();}
    }
    return (await responses).map(result=>{
      if(result.status==='rejected')throw result.reason;
      return result.value;
    });
  }
  function unshareable(file){
    const a=actor(file.actor);
    const rows=[['pending PDF','pdf-zh'],['failed PDF','pdf-zh'],['wrong file type','image']].map(([label,kind])=>({
      label,kind,file:{...file,id:randomUUID(),objectVersion:randomUUID(),nativeVersion:randomUUID()},key:randomUUID(),
    }));
    change(rows.map((row,index)=>`
      INSERT INTO site_private.s49_files VALUES(${qid(a.siteId)},${qid(row.file.id)},${qid(row.file.objectVersion)},
        '${row.kind}','Isolated denial fixture ${index}',123,'${'0'.repeat(64)}');
      INSERT INTO site_private.s49_file_operations VALUES(${qid(a.siteId)},${qid(row.key)},${qid(a.uid)},
        ${qid(a.sid)},${qid(a.grantId)},'upload',${qid(row.file.id)},'${'0'.repeat(64)}');
      ${index===1?`INSERT INTO site_private.s49_file_receipts(site_id,request_id,asset_id,state)
         VALUES(${qid(a.siteId)},${qid(row.key)},${qid(row.file.id)},'failed');`:''}
      ${index===2?`INSERT INTO site_private.s49_ready_files VALUES(${qid(a.siteId)},${qid(row.file.id)},
         ${qid(row.file.objectVersion)},${qid(row.file.nativeVersion)},'${'0'.repeat(64)}',${qid(row.key)});`:''}
      `).join(''));
    save('nonShareableFixtures',rows.map(({label,key,file})=>({label,key,id:file.id})));
    return rows;
  }
  async function security({http,unaffected,expect,verifyAccountSwitch,targeted=false}){
    const alice=actor('alice'),bob=actor('bob');
    const check={};
    try{
      budget.take('independentSqlObservations');
      sql('BEGIN READ ONLY; SET LOCAL ROLE authenticated; SELECT token_digest FROM site_private.pdf_shares; ROLLBACK;');
      assert.fail('Private tables are unexpectedly readable');
    }catch(error){
      assert.equal(error.code,'SQLSTATE_42501');
      check.directTable='42501';
    }
    for(const [role,args] of [['ordinary',"SET LOCAL ROLE authenticated;"],['anonymous',"SET LOCAL ROLE anon;"]]){
      try{
        budget.take('independentSqlObservations');
        sql("BEGIN; "+args+" SELECT site_api.s411_share_owner('list',NULL,NULL); ROLLBACK;");
        assert.fail('An unauthorized role called the isolated Owner function');
      }catch(error){
        assert.equal(error.code,'SQLSTATE_42501');
        check[role+'Rpc']='42501';
      }
    }
    const raw=unaffected.file;
    const path='/object/authenticated/users-site-assets-private/'+alice.siteId+'/'+raw.id+'/'+raw.objectVersion+'.pdf?versionId='+raw.nativeVersion;
    for(const [kind,token] of [['anonymous',undefined],['readerWithoutLease',null],['bob',tokens.bob]]){
      budget.http('storage','private_without_lease','storageOwnerReadsAndVerifierReads');
      const perform=credential=>fetch(endpoint+path,{redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{apikey:stage.auth.publishableKey,...(credential?{authorization:'Bearer '+credential}:{})}});
      const reply=token===null?await transport.reader.withCredential(perform):await perform(token);
      assert.ok([400,401,403,404].includes(reply.status),'storage must deny '+kind);
      check[kind+'Storage']=reply.status;
      await reply.body?.cancel();
    }
    if(targeted)expect(await http.list('bob',undefined,{warm:true}),200,'valid owner before qualification timebox');
    change(`UPDATE site_private.pdf_share_grants SET expires_at=clock_timestamp()+interval '3 seconds'
      WHERE site_id=${qid(bob.siteId)} AND revoked_at IS NULL;`);
    const expiry=observe(`SELECT to_json(expires_at) FROM site_private.pdf_share_grants WHERE site_id=${qid(bob.siteId)};`);
    await awaitExpiry(expiry);
    const qualifiedDenied=expect(await http.list('bob',undefined,targeted?{warm:true}:{}),403,'independent share qualification timeout');
    if(targeted){
      assert.equal(qualifiedDenied.reusedSocket,true,'warm authenticated management connection');
      check.warmManagement=true;
    }
    check.qualificationTimeout=await reasons(bob);
    assert.deepEqual(check.qualificationTimeout,{qualification:false,grant:true,session:true});
    budget.take('specialtyGrants');
    change(`UPDATE site_private.pdf_share_grants SET granted_at=clock_timestamp(),expires_at=clock_timestamp()+interval '2 minutes',
      revoked_at=NULL WHERE site_id=${qid(bob.siteId)};`);
    if(targeted)expect(await http.list('alice',undefined,{warm:true}),200,'valid owner before grant revoke');
    change(`UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout'
      WHERE id=${qid(alice.grantId)} AND revoked_at IS NULL;`);
    const grantDenied=expect(await http.list('alice',undefined,targeted?{warm:true}:{}),403,'current account but revoked parent grant');
    if(targeted)assert.equal(grantDenied.reusedSocket,true,'warm connection after parent Grant revoke');
    expect(await http.recipient(unaffected.token,{method:'HEAD',warm:true}),200,'recipient independent from revoked Owner');
    check.parentRevoked=await reasons(alice);
    assert.deepEqual(check.parentRevoked,{qualification:true,grant:false,session:true});
    if(targeted)expect(await http.list('bob'),200,'valid owner before Session timebox');
    change(`UPDATE auth.sessions SET not_after=clock_timestamp()+interval '3 seconds' WHERE id=${qid(bob.sid)};`);
    const bobExpiry=observe(`SELECT to_json(not_after) FROM auth.sessions WHERE id=${qid(bob.sid)};`);
    await awaitExpiry(bobExpiry);
    const bobDenied=await http.list('bob');
    assert.ok((targeted?[401,403]:[401,403,503]).includes(bobDenied.status));
    const stale=await transport.rpc('s411_share_owner',tokens.bob,{view_key:'list',command_raw:null,fingerprint_arg:null});
    assert.equal(stale.status,403);
    check.sessionExpired={...(await reasons(bob)),worker:safelyObservedStatus(bobDenied),nativeCode:stale.value.code};
    assert.deepEqual({qualification:check.sessionExpired.qualification,grant:check.sessionExpired.grant,
      session:check.sessionExpired.session},{qualification:true,grant:true,session:false});
    await verifyAccountSwitch();
    change(`UPDATE site_private.pdf_share_runtime SET reader_enabled=false,owner_enabled=false;`);
    const closed=await http.recipient(unaffected.token,{method:'HEAD',warm:true});
    expect(closed,404,'emergency close even on warm recipient connection');
    check.emergencyClosed={status:closed.status,reusedSocket:closed.reusedSocket};
    return check;
  }
  function reasons(a){
    return observe(`SELECT json_build_object(
      'qualification',EXISTS(SELECT FROM site_private.pdf_share_grants WHERE site_id=${qid(a.siteId)}
        AND revoked_at IS NULL AND expires_at>clock_timestamp()),
      'grant',EXISTS(SELECT FROM site_private.business_session_grants WHERE id=${qid(a.grantId)} AND revoked_at IS NULL
        AND expires_at>clock_timestamp()),
      'session',EXISTS(SELECT FROM auth.sessions WHERE id=${qid(a.sid)} AND not_after>clock_timestamp()));`);
  }
  async function rollbackReceipt(key,operation){
    change(`CREATE FUNCTION site_private.s411_share_test_reject_receipt() RETURNS trigger
      LANGUAGE plpgsql SET search_path='' AS $rollback$
      BEGIN
        IF NEW.request_id=${qid(key)} THEN RAISE invalid_parameter_value; END IF;
        RETURN NEW;
      END; $rollback$;
      CREATE TRIGGER s411_share_test_reject_receipt BEFORE INSERT ON site_private.pdf_share_receipts
        FOR EACH ROW EXECUTE FUNCTION site_private.s411_share_test_reject_receipt();`);
    try{return await operation();}
    finally{
      change(`DROP TRIGGER s411_share_test_reject_receipt ON site_private.pdf_share_receipts;
        DROP FUNCTION site_private.s411_share_test_reject_receipt();`);
    }
  }
  async function leaks(secrets,responseAudit){
    const rows=observe(`SELECT json_build_array(
      (SELECT json_agg(row_to_json(s)) FROM site_private.pdf_shares s),
      (SELECT json_agg(row_to_json(r)) FROM site_private.pdf_share_receipts r),
      (SELECT json_agg(row_to_json(l)) FROM site_private.pdf_share_read_leases l));`);
    const logs=[
      ...(workerLog?[workerLog]:[]),
      ...readdirSync(output).filter(name=>/\.(?:json|ndjson)$/.test(name)).map(name=>join(output,name)),
      ...readdirSync(output).filter(name=>name.endsWith('.log')).map(name=>join(output,name)),
      ...readdirSync(join(database,'log')).filter(name=>name.endsWith('.json')).map(name=>join(database,'log',name)),
    ].filter(existsSync);
    const surfaces=new Map([['privateDatabase',Buffer.from(JSON.stringify(rows))],
      ...logs.map((path,index)=>['file-'+index+'-'+path.split('/').at(-1),readFileSync(path)])]);
    const matches=[];
    for(const [location,bytes] of surfaces){
      const count=tokenHits(bytes,secrets);
      if(count)matches.push({location,matchedTokens:count});
    }
    const workerResponses=await responseAudit?.scan(secrets);
    if(workerResponses)assert.ok(workerResponses.browsers.chrome&&workerResponses.browsers.safari,'Expected Chrome and Safari responses');
    const noRawBearer=matches.length===0&&!workerResponses?.matches.length;
    const result={tokensChecked:secrets.size,logs:logs.length,tables:3,workerResponses,matches,noRawBearer};
    if(!noRawBearer)save('tokenLeakAudit',result);
    assert.equal(noRawBearer,true,'SHARE_BEARER_LEAK');
    return result;
  }
  return {
    share,reference,counters,concurrent,unshareable,serverUtc,awaitExpiry,expiry,historyAudit,security,rollbackReceipt,leaks,
    loseResponse:transport.loseResponse,holdRead:transport.holdRead,
    grant:(kind,name)=>scope.grant(kind,actor(name)),
    asset(name,id,key){
      const a=actor(name);
      const row=observe(`SELECT row_to_json(item) FROM (
        SELECT f.site_id AS site,f.asset_id AS asset, f.object_version AS "objectVersion", f.kind,
          f.byte_size AS size, f.sha256 AS sha256, 'application/pdf' AS mime,
          o.version AS "registryVersion",o.metadata->>'mimetype' AS "nativeMime",o.xmin::text AS xmin,
          p.actor_uid AS owner,p.actor_sid AS session,p.grant_id AS grant,
          v.native_version AS "nativeVersion",v.verifier_sha256 AS "sealDigest",v.upload_request_id AS request,r.state AS ready
        FROM site_private.s49_files f JOIN site_private.s49_ready_files v USING(site_id,asset_id,object_version)
        JOIN site_private.s49_file_receipts r ON (r.site_id,r.request_id)=(v.site_id,v.upload_request_id)
        JOIN site_private.s49_file_operations p ON (p.site_id,p.request_id)=(v.site_id,v.upload_request_id)
        JOIN storage.objects o ON o.bucket_id='users-site-assets-private' AND o.archived_at IS NULL AND NOT o.is_delete_marker
          AND o.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.pdf'
        WHERE f.asset_id=${qid(id)} AND f.site_id=${qid(a.siteId)} AND p.request_id=${qid(key)}) item;`);
      assert.deepEqual([row.owner,row.session,row.grant,row.nativeMime],[a.uid,a.sid,a.grantId,'application/pdf']);
      assert.match(row.xmin,/^\d+$/);
      return row;
    },
    protectedVersion(file){
      return observe(`SELECT json_build_object(
        'shareForeignKey',EXISTS(SELECT FROM pg_constraint WHERE conrelid='site_private.pdf_shares'::regclass
          AND confrelid='site_private.s49_ready_files'::regclass AND convalidated AND confdeltype='r'),
        'currentReference',(SELECT asset_id FROM site_private.s49_file_revisions WHERE site_id=${qid(file.site)}
          AND slot='pdf-en' ORDER BY revision DESC LIMIT 1),
        'oldVersionPresent',EXISTS(SELECT FROM storage.objects WHERE version=${qid(file.nativeVersion)}::text
          AND archived_at IS NULL AND NOT is_delete_marker));`);
    },
  };
}
