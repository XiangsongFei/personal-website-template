import assert from 'node:assert/strict';
import {createPublicKey,randomBytes,randomUUID,verify as verifySignature} from 'node:crypto';
import {createBusinessBinding} from '../../lib/business/binding.mjs';
import {accountContext,createIdentityAdapter} from '../../lib/business/identity.mjs';
import {grantBytes,hex,proofBytes,sha256,uuid} from '../../lib/business/protocol.mjs';
import {verifySecurityEnvelope} from '../../lib/business/r3-verifier.mjs';
import {s49Issuer,s49Project} from './grant-bootstrap.mjs';
import {project as j4Project} from '../j1-a/sql.mjs';
import {j5NativeTarget} from '../j5/native-target.mjs';
import {j6aNativeTarget} from '../j6/native-target.mjs';

const registrar='ecv_s3_registration_login';
const currentSecond=()=>Math.floor(Date.now()/1000);
const id=value=>{
  assert.ok(uuid(value),'Expected a native UUID');
  return "'"+value+"'";
};
const time=value=>{
  assert.ok(Number.isSafeInteger(value)&&value>0);
  return 'to_timestamp('+value+')';
};
const safeJson=value=>"'"+JSON.stringify(value).replaceAll("'","''")+"'::jsonb";

export function verifyGoTrueClaims(token,jwk){
  assert.match(token,/^[\w-]+[.][\w-]+[.][\w-]+$/);
  const [header,payload,signature]=token.split('.');
  const {alg,kid}=JSON.parse(Buffer.from(header,'base64url'));
  assert.equal(alg,'ES256');
  assert.equal(kid,jwk.kid);
  assert.ok(verifySignature('sha256',Buffer.from(header+'.'+payload),
    {key:createPublicKey({key:jwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url')));
  return JSON.parse(Buffer.from(payload,'base64url'));
}

export function nativeQualification({jwk,readUser,sql,rpc,admitGrant,admitGeneration,j4Run,j5Run,j6aRun,observeOriginals=()=>{}}){
  assert.ok([j4Run,j5Run,j6aRun].filter(run=>run!==undefined).length<=1,'NATIVE_QUALIFICATION_SOURCE_PROFILE');
  if(j4Run!==undefined)assert.match(j4Run,/^j4-[a-f0-9]{16}$/,'J4_QUALIFICATION_RUN');
  if(j5Run!==undefined)j5NativeTarget(j5Run);
  if(j6aRun!==undefined)j6aNativeTarget(j6aRun);
  const pinned=j4Run!==undefined||j5Run!==undefined||j6aRun!==undefined;
  const project=pinned?j4Project:s49Project;
  const identity=createIdentityAdapter({issuer:s49Issuer,auth:{
    getClaims:async token=>({data:{claims:verifyGoTrueClaims(token,jwk)}}),
    getUser:async token=>({data:{user:await readUser(token)}}),
  }});
  const binding=createBusinessBinding({project,authIssuer:s49Issuer,
    privateOrigin:'https://users.draft.example.invalid',registrarHost:'db.s49.example.invalid',testOnly:true});
  let ownsRegistrar=false;
  let generation;
  return {
    async issue({ownerTokens,workerToken,runId,siteKeys,proofIds}){
      if(pinned){
        assert.ok(uuid(runId),'J4_QUALIFICATION_RUN_ID');
        assert.deepEqual(Object.keys(siteKeys??{}).sort(),['alice','bob'],'J4_QUALIFICATION_SITES');
        assert.ok(Object.values(siteKeys).every(uuid)&&siteKeys.alice!==siteKeys.bob,'J4_QUALIFICATION_ORIGINAL_KEYS');
        if(proofIds){
          assert.deepEqual(Object.keys(proofIds).sort(),['alice','bob'],'J4_QUALIFICATION_PROOFS');
          assert.ok(Object.values(proofIds).every(uuid)&&proofIds.alice!==proofIds.bob,'J4_QUALIFICATION_PROOF_IDS');
        }
      }else{
        assert.equal(siteKeys,undefined);
        assert.equal(proofIds,undefined);
      }
      assert.equal(ownerTokens.length,2);
      assert.equal(generation,undefined);
      const handles=await Promise.all([...ownerTokens,workerToken].map(token=>identity.verifyAccount(token)));
      const subjects=handles.map(accountContext);
      assert.equal(new Set(subjects.map(x=>x.uid)).size,3);
      assert.equal(new Set(subjects.map(x=>x.session_id)).size,3);
      const opensAt=currentSecond();
      const activationDeadline=opensAt+110;
      const grantDeadline=opensAt+26*60;
      const verifyingDeadline=grantDeadline+60;
      generation='s49-'+randomBytes(10).toString('hex');
      const originals=['alice','bob'].map(slot=>({slot,slug:'s49-acceptance-'+slot,
        siteRequest:siteKeys?.[slot]??randomUUID(),proofId:proofIds?.[slot]??randomUUID()}));
      if(pinned)await observeOriginals({runId,generation,owners:originals.map((record,index)=>({...record,uid:subjects[index].uid,
        sid:subjects[index].session_id})),worker:{uid:subjects[2].uid,sid:subjects[2].session_id}});
      const macKey=await crypto.subtle.importKey('raw',randomBytes(32),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const signing={project,id:generation,notBefore:opensAt-5,signUntil:activationDeadline,
        verifyUntil:verifyingDeadline,revoked:false,macKey};
      await admitGeneration();
      const sessionPairs=subjects.map(x=>'('+id(x.uid)+'::uuid,'+id(x.session_id)+'::uuid)').join(',');
      const result=sql(`BEGIN;
        SELECT pg_advisory_xact_lock(3303,5);
        DO $scope$ BEGIN
          IF EXISTS(SELECT FROM site_private.proof_generations)
            OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE singleton AND NOT enabled AND NOT proof_verifier_ready
              AND project_ref='${project}' AND auth_issuer='${s49Issuer}')
            OR (SELECT count(*) FROM auth.users)<>3 OR (SELECT count(*) FROM auth.sessions)<>3
            OR (SELECT count(*) FROM auth.sessions WHERE (user_id,id) IN (${sessionPairs})
              AND created_at+interval '30 minutes'>${time(grantDeadline)}
              AND (not_after IS NULL OR not_after>${time(grantDeadline)}))<>3
            OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${registrar}' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
              AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolinherit)
          THEN RAISE EXCEPTION 'S49_NATIVE_QUALIFICATION_SCOPE'; END IF;
        END $scope$;
        UPDATE auth.sessions SET not_after=least(coalesce(not_after,created_at+interval '30 minutes'),created_at+interval '30 minutes')
          WHERE (user_id,id) IN (${sessionPairs});
        INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
          VALUES('${generation}',${time(signing.notBefore)},${time(signing.signUntil)},${time(signing.verifyUntil)});
        INSERT INTO site_private.user_security_state(auth_user_id,business_enabled,security_hold,hold_reason)
          VALUES ${subjects.slice(0,2).map(x=>'('+id(x.uid)+",true,false,'none')").join(',')};
        INSERT INTO s49_bootstrap.scopes(position,run_id,owner_uid,owner_sid,site_request,site_slug,proof_id,project_ref,
          generation,epoch,opens_at,activation_deadline,grant_deadline) VALUES
          ${originals.map((x,index)=>'('+[index+1,id(runId),id(subjects[index].uid),id(subjects[index].session_id),
            id(x.siteRequest),"'"+x.slug+"'",id(x.proofId),"'"+project+"'","'"+generation+"'",0,
            time(opensAt),time(activationDeadline),time(grantDeadline)].join(',')+')').join(',')};
        ALTER ROLE ${registrar} LOGIN;
        COMMIT;`);
      ownsRegistrar=true;
      assert.ok(typeof result==='string');
      const owners=[];
      for(const [index,record] of originals.entries()){
        const token=ownerTokens[index];
        const actor=subjects[index];
        const created=await rpc('create_site',token,{input:{schema_version:1,request_id:record.siteRequest,slug:record.slug,default_locale:'en'}});
        assert.equal(created.status,200,'Native site creation');
        assert.ok(uuid(created.value.site_id)&&created.value.persisted===true&&created.value.request_id===record.siteRequest);
        await admitGrant();
        const issued=currentSecond();
        const proof={version:1,project,action:'issue',purpose:'business',uid:actor.uid,session_id:actor.session_id,
          epoch:0,proof_id:record.proofId,issued_at:issued,expires_at:Math.min(issued+50,activationDeadline),payload_digest:'',
          key_id:generation,event:'password-login'};
        proof.payload_digest=await sha256(grantBytes(proof));
        const signature=hex(await crypto.subtle.sign('HMAC',macKey,proofBytes(proof)));
        const checked=await verifySecurityEnvelope('issue',handles[index],{proof,signature},{binding,enabled:true,identity,
          lookupKey:async key=>key===generation?signing:null});
        assert.equal(sql('SELECT site_private.register_business_ticket('+safeJson(checked)+');',registrar),'t');
        const granted=await rpc('apply_business_grant',token,{envelope:{proof:checked}});
        assert.equal(granted.status,200,'Native grant issue');
        assert.ok(uuid(granted.value.grant_id)&&granted.value.status==='active');
        assert.equal(Date.parse(granted.value.expires_at),grantDeadline*1000);
        owners.push({...record,uid:actor.uid,sid:actor.session_id,siteId:created.value.site_id,grantId:granted.value.grant_id});
      }
      assert.notEqual(owners[0].siteId,owners[1].siteId);
      return {owners,worker:{uid:subjects[2].uid,sid:subjects[2].session_id},generation,grantDeadline};
    },
    closeRegistrar(){
      if(!ownsRegistrar)return;
      sql('ALTER ROLE '+registrar+' NOLOGIN;');
      assert.equal(sql(`SELECT NOT rolcanlogin AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE usename='${registrar}')
        FROM pg_roles WHERE rolname='${registrar}';`),'t');
      ownsRegistrar=false;
    },
  };
}
