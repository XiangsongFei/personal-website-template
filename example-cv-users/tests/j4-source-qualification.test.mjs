import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {issuer} from '../scripts/j1-a/sql.mjs';
import {portClosed} from '../scripts/j1-a/target.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createAcceptanceMeter} from '../scripts/j3-j4/plan.mjs';
import {createJ4SourceFoundation} from '../scripts/j4/source-foundation.mjs';
import {createJ4SourceQualification,j4SourceQualificationSql,observeJ4SourceOriginalKeys} from '../scripts/j4/source-qualification.mjs';
import {runtime} from './runtime.mjs';

const requested=process.env.J4_TEST_SOURCE_QUALIFICATION==='1';
const configPath=process.env.J3_TEST_PG_TOOLS;
const artifact=process.env.J3_REHEARSAL_DIST;
const journal=process.env.J4_TEST_SOURCE_QUALIFICATION_JOURNAL;

test('J4 source bootstrap exposes only creation and issuance on the pinned closed database',()=>{
  const run='j4-'+'a'.repeat(16),identity='1'.repeat(64);
  const sql=j4SourceQualificationSql({run,identity});
  assert.match(sql.openAuth,/NOT \(\s*EXISTS\(SELECT FROM site_private[.]business_runtime/);
  assert.match(sql.openBootstrap,/GRANT EXECUTE ON FUNCTION site_api[.]create_site\(jsonb\),site_api[.]apply_business_grant\(jsonb\)/);
  assert.doesNotMatch(sql.openBootstrap,/s49_prepare_upload|ALL FUNCTIONS|REENABLE|enabled\s*=\s*true/);
  assert.match(sql.closeIdentity,/J4_SOURCE_IDENTITY_NOT_DRAINED/);
  const owners=['alice','bob'].map(slot=>({slot,uid:randomUUID(),sid:randomUUID(),siteRequest:randomUUID(),proofId:randomUUID()}));
  const read=observeJ4SourceOriginalKeys({run,identity},{runId:randomUUID(),generation:'s49-'+'b'.repeat(20),owners});
  assert.match(read,/^BEGIN READ ONLY;/);
  assert.match(read,/pg_xact_status\(s[.]site_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]register_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]issue_xid\)/);
  for(const owner of owners)for(const key of ['uid','sid','siteRequest','proofId'])assert.ok(read.includes(owner[key]));
  assert.doesNotMatch(read,/\b(?:UPDATE|DELETE|INSERT|GRANT|ALTER)\b/);
});

test('J4 native source creates two scoped sites and grants through live Worker, GoTrue and PostgREST',
  {skip:!requested||process.platform!=='darwin',timeout:150000},async testCase=>{
    assert.ok(configPath&&artifact,'J4_SOURCE_QUALIFICATION_TEST_INPUTS');
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const tools=nativeBinaries(config.tools);
    const stock=stockStorageInputs(config.storageSource);
    const meter=createAcceptanceMeter('J4');
    const run='j4-'+randomBytes(8).toString('hex');
    const runId=randomUUID();
    const siteKeys={alice:randomUUID(),bob:randomUUID()};
    const evidence={};
    if(journal)writeFileSync(journal,'',{flag:'wx',mode:0o600});
    const foundation=createJ4SourceFoundation({run,config,inputs:{binding:{tools}},stock,take:meter.take,save(){}});
    let authority,worker,installed,complete,retired=false;
    try{
      installed=await foundation.install();
      authority=createJ4SourceQualification({run,foundation:installed,tools,siteKeys,take:meter.take,freeze:meter.freeze,
        persist(change){
          if(journal)appendFileSync(journal,JSON.stringify(change)+'\n',{flag:'a',flush:true});
          Object.assign(evidence,change);
        }});
      const {auth,accounts,publicKey}=await authority.start();
      assert.equal(publicKey.kid,run+'-source');
      const origin='https://localhost:19441';
      worker=runtime({bindings:{
        USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_SUPABASE_URL:new URL(issuer).origin,
        USERS_PUBLISHABLE_KEY:auth.publishableKey,USERS_APP_ORIGIN:origin,USERS_CURRENT_PASSWORD_POLICY:'ON',
      },outboundService:request=>auth.fromWorker(request)},artifact);
      for(const slot of ['alice','bob']){
        const {email,password}=accounts[slot];
        meter.take({worker:1});
        const login=await worker.dispatchFetch(origin+'/api/account/login',
          {method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password})});
        assert.equal(login.status,200,'J4_SOURCE_NATIVE_WORKER_LOGIN');
        assert.ok(login.headers.getSetCookie().some(value=>value.startsWith('__Host-ecv-users-session')));
        await login.body?.cancel();
      }
      complete=await authority.qualify(runId);
      assert.deepEqual(complete.owners.map(owner=>owner.siteRequest),[siteKeys.alice,siteKeys.bob]);
      assert.equal(complete.owners[0].uid,accounts.alice.uid);
      assert.equal(complete.owners[1].uid,accounts.bob.uid);
      assert.equal(complete.worker.uid,accounts.worker.uid);
      assert.notEqual(complete.owners[0].siteId,complete.owners[1].siteId);
      assert.equal(complete.observation.gatesClosed,true);
      assert.ok(complete.observation.rows.every(row=>row.originalReceipt&&row.proofBound));
      assert.equal(evidence.originals.runId,runId);
      if(journal){
        const rows=readFileSync(journal,'utf8').trim().split('\n').map(line=>JSON.parse(line));
        assert.deepEqual(rows.map(row=>Object.keys(row)[0]),['sqlSHA','originals','observed']);
        assert.equal(rows[1].originals.runId,runId);
      }
      await assert.rejects(authority.qualify(runId),/J4_SOURCE_QUALIFICATION_PHASE/);
    }finally{
      meter.freeze();
      try{
        try{await worker?.dispose();}
        finally{
          if(authority){await authority.close();retired=true;}
        }
      }finally{
        const stop=await foundation.close(Boolean(installed)&&(!authority||retired));
        assert.equal(stop.verified,true);
        const used=meter.snapshot();
        testCase.diagnostic(JSON.stringify({qualification:complete?'COMMITTED_ORIGINAL_KEYS':'STOP',...evidence,
          consumed:{normal:{auth:used.normal.auth,worker:used.normal.worker,rpc:used.normal.rpc,sql:used.normal.sql,
            logins:used.normal.logins,grants:used.normal.grants,generations:used.normal.generations,
            nativeWrites:used.normal.nativeWrites,keyReads:used.normal.keyReads,nativeCreates:used.normal.nativeCreates},
          reserve:{sql:used.reserve.sql,safety:used.reserve.safetyMutations}},stopped:stop.verified}));
      }
    }
    assert.equal(existsSync(installed.target.root),false);
    assert.ok(await portClosed(19442));
    assert.ok(await portClosed(19443));
  });
