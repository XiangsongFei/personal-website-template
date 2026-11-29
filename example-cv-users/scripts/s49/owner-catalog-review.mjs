import assert from 'node:assert/strict';
import {originalWriteObservationSql} from './write-journal.mjs';
import {committedDiagnosticXids,delegatedPolicyReview} from './delegated-policy-review.mjs';
import {textBridgeReview} from './text-bridge-review.mjs';

// Exercise the installed Owner queries over a rollback-only fixture. This
// checks the PostgreSQL role and predicate, without claiming a signed JWT.
export function reviewOwnerCatalog(sql,{delegated=false,privateText=false}={}){
  const ids=Array.from({length:25},(_,index)=>'00000000-0000-4000-8300-'+String(index+1).padStart(12,'0'));
  const [owner,ownerSid,worker,workerSid,site,run,grant,proof]=ids;
  const [project,otherProject,method,asset,version,nativeVersion,upload,permit,claim,verify,reference,wrongReference]=ids.slice(8);
  const projectEntry=(id,title,position,methods=[])=>({
    id,position,translations:{zh:{title},en:{title}},methods:{zh:methods,en:[]},
  });
  const original=projectEntry(project,'Original map',0,[{id:method,position:0,value:'Mapping'}]);
  const other=projectEntry(otherProject,'Other work',1);
  // Fixture revisions stand in for already-saved text. Only the file-reference
  // operation below is invoked through the installed candidate SQL.
  const projectRevision=(revision,...entries)=>`INSERT INTO site_private.resume_text_revisions
    (site_id,section,revision,content,actor_uid,request_id)
    VALUES ('${site}','projects',${revision},'${JSON.stringify({entries})}'::jsonb,'${owner}',gen_random_uuid());`;
  const [lease,trace,readLease,readTrace,verifyTrace]=ids.slice(20);
  const actor={siteId:site,uid:owner,sid:ownerSid,grantId:grant};
  const delegatedReview=delegated?delegatedPolicyReview({owner,ownerSid,worker,workerSid,site,asset,version,nativeVersion,
    permit,upload,claim,verify,lease,trace,readLease,readTrace,verifyTrace,committed:committedDiagnosticXids(sql),
  }):'';
  const referenceEvidence=originalWriteObservationSql({operation:'reference',actor,
    intent:{requestId:reference,slot:'project:'+project,assetId:asset,expectedRevision:0,fingerprint:'e'.repeat(64)},
  }).trimEnd().slice(0,-1);
  const uploadEvidence=originalWriteObservationSql({operation:'upload',actor,
    intent:{requestId:upload,fingerprint:'d'.repeat(64),digest:'c'.repeat(64),size:500},
  }).trimEnd().slice(0,-1);
  const generation='s49-catalog-visibility-review';
  const callAs=(uid,sid)=>`
    SELECT set_config('request.jwt.claims',jsonb_build_object(
      'iss','http://127.0.0.1:56321/auth/v1','sub','${uid}','session_id','${sid}',
      'aud','authenticated','role','authenticated','is_anonymous',false,
      'exp',floor(extract(epoch FROM clock_timestamp()+interval '10 minutes')),
      'amr',jsonb_build_array(jsonb_build_object('method','password')))::text,true) IS NOT NULL AS context_set \\gset
    SET LOCAL SESSION AUTHORIZATION ecv_s3_internal_api_login;
    SET LOCAL ROLE authenticated;`;
  const resetSession='RESET ROLE; RESET SESSION AUTHORIZATION;';
  const mustDeny=`DO $denied$ BEGIN
    BEGIN
      PERFORM site_api.s49_file_catalog();
      RAISE EXCEPTION 'Catalog unexpectedly granted access';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END $denied$;`;

  const exact=JSON.parse(sql(`BEGIN;
    DO $fence$ BEGIN
      IF session_user<>'supabase_admin' OR current_database()<>'ecv_s49_r02'
        OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses')<>''
        OR EXISTS(SELECT FROM auth.users) OR EXISTS(SELECT FROM site_private.s49_native_runs)
        OR EXISTS(SELECT FROM storage.objects)
        OR NOT EXISTS(SELECT FROM site_private.business_runtime WHERE NOT enabled AND NOT proof_verifier_ready)
      THEN RAISE EXCEPTION 'Owner catalog review requires a disposable empty closed target'; END IF;
    END $fence$;
    INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous)
    VALUES ('${owner}','owner@s49-review.example.invalid',clock_timestamp(),false),
           ('${worker}','worker@s49-review.example.invalid',clock_timestamp(),false);
    INSERT INTO auth.sessions(id,user_id,created_at,not_after)
    VALUES ('${ownerSid}','${owner}',clock_timestamp(),clock_timestamp()+interval '10 minutes'),
           ('${workerSid}','${worker}',clock_timestamp(),clock_timestamp()+interval '10 minutes');
    INSERT INTO site_data.sites(id,owner_auth_user_id) VALUES ('${site}','${owner}');
    INSERT INTO site_data.site_members(site_id,auth_user_id,role,state) VALUES ('${site}','${owner}','owner','active');
    INSERT INTO site_data.site_publications(site_id) VALUES ('${site}');
    INSERT INTO site_private.user_security_state(auth_user_id,business_enabled,security_hold,hold_reason)
      VALUES ('${owner}',true,false,'none');
    INSERT INTO site_private.proof_generations(key_id,not_before,sign_until,verify_until)
      VALUES ('${generation}',now()-interval '1 minute',now()+interval '1 minute',now()+interval '10 minutes');
    INSERT INTO site_private.business_session_grants(id,auth_user_id,auth_session_id,security_epoch,purpose,issued_at,
      last_renewed_at,expires_at,absolute_expires_at,issuer_version)
      VALUES ('${grant}','${owner}','${ownerSid}',0,'business',now(),now(),now()+interval '5 minutes',
        now()+interval '10 minutes','r3-ticket-v1:${generation}');
    INSERT INTO site_private.grant_proofs(proof_id,project_ref,auth_user_id,auth_session_id,action,security_epoch,
      request_digest,issued_at,expires_at,consumed_at,key_id,proof_fingerprint,grant_result)
      SELECT '${proof}',project_ref,'${owner}','${ownerSid}','issue',0,repeat('a',64),now(),
        now()+interval '1 minute',now(),'${generation}',repeat('b',64),jsonb_build_object('grant_id','${grant}')
        FROM site_private.business_runtime;
    INSERT INTO site_private.s49_native_runs(id,project_ref,auth_issuer,opens_at,expires_at,generation,worker_uid,worker_sid)
      SELECT '${run}',project_ref,auth_issuer,now(),now()+interval '5 minutes','${generation}','${worker}','${workerSid}'
        FROM site_private.business_runtime;
    INSERT INTO site_private.s49_run_owners(run_id,owner_uid,owner_sid,site_id,grant_id,issued_proof_id)
      VALUES ('${run}','${owner}','${ownerSid}','${site}','${grant}','${proof}');

    ${privateText?'SAVEPOINT private_text_matrix;'+textBridgeReview({site,run,owner,ownerSid,worker,workerSid,grant,callAs,resetSession,
      project:'e45d931a-b18e-4a5f-86b3-c3e5340906d4'})+'ROLLBACK TO private_text_matrix;':''}
    ${privateText?`INSERT INTO s49_text_bridge.windows VALUES ('${run}');`:''}
    GRANT EXECUTE ON FUNCTION site_api.s49_file_authority(),site_api.s49_file_catalog() TO authenticated;
    ${callAs(owner,ownerSid)}
    SELECT jsonb_build_object('authority',site_api.s49_file_authority(),'catalog',site_api.s49_file_catalog());
    ${resetSession}
    ${projectRevision(1,original,other)}
    INSERT INTO site_private.s49_files(site_id,asset_id,object_version,kind,display_name,byte_size,sha256)
      VALUES ('${site}','${asset}','${version}','image','map.png',500,repeat('c',64));
    INSERT INTO site_private.s49_file_operations(site_id,request_id,actor_uid,actor_sid,grant_id,kind,asset_id,fingerprint)
      VALUES ('${site}','${upload}','${owner}','${ownerSid}','${grant}','upload','${asset}',repeat('d',64));
    INSERT INTO site_private.s49_native_permits(id,run_id,site_id,asset_id,owner_uid,owner_sid,grant_id,issued_proof_id,
      prepare_key,claim_key,authorize_verify_key,expires_at)
      VALUES ('${permit}','${run}','${site}','${asset}','${owner}','${ownerSid}','${grant}','${proof}',
        '${upload}','${claim}','${verify}',now()+interval '5 minutes');
    ${delegatedReview}
    INSERT INTO site_private.s49_ready_files(site_id,asset_id,object_version,native_version,verifier_sha256,upload_request_id)
      VALUES ('${site}','${asset}','${version}','${nativeVersion}',repeat('c',64),'${upload}');
    GRANT EXECUTE ON FUNCTION site_api.s49_file_reference(uuid,text,uuid,bigint,text) TO authenticated;
    ${privateText?`GRANT EXECUTE ON FUNCTION site_api.s49_catalog_context(),site_api.s49_content_context(uuid,uuid),
      site_api.s49_file_ready(uuid),site_api.s49_file_read_lease(uuid,uuid) TO authenticated;`:''}
    ${callAs(owner,ownerSid)}
    ${privateText?`DO $combined$ DECLARE item jsonb; catalog jsonb; BEGIN
      item:=site_api.s49_content_context('${asset}','1a030612-aaa3-4080-ad99-3644542404e1');
      catalog:=site_api.s49_catalog_context();
      IF (item->'authority'->>'siteId',item->'asset'->>'id',item->'lease'->>'nativeVersion',catalog->'catalog'->>'siteId')
        IS DISTINCT FROM ('${site}','${asset}','${nativeVersion}','${site}')
      THEN RAISE EXCEPTION 'Combined file read changed qualification or version'; END IF;
      BEGIN
        PERFORM site_api.s49_content_context(gen_random_uuid(),gen_random_uuid());
        RAISE EXCEPTION 'Combined file read accepted an unbound asset';
      EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
    END $combined$;`:''}
    DO $association$
    DECLARE reply jsonb;
    BEGIN
      reply:=site_api.s49_file_reference('${reference}','project:${project}','${asset}',0,repeat('e',64));
      IF (reply->>'state',reply->>'assetId',reply->>'revision') IS DISTINCT FROM ('ready','${asset}','1')
      THEN RAISE EXCEPTION 'Current project slot was not associated'; END IF;
      BEGIN
        PERFORM site_api.s49_file_reference('${wrongReference}','project:${method}','${asset}',1,repeat('f',64));
        RAISE EXCEPTION 'Project method UUID accepted as a project UUID';
      EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
    END $association$;
    ${resetSession}
    ${projectRevision(2,{...other,position:0},projectEntry(project,'Renamed map',1,original.methods.zh))}
    ${callAs(owner,ownerSid)}
    DO $reorder$
    DECLARE catalog jsonb:=site_api.s49_file_catalog();
    BEGIN
      IF catalog->'references' IS DISTINCT FROM jsonb_build_object('project:${project}','${asset}')
         OR catalog->'projectIds' IS DISTINCT FROM jsonb_build_array('${project}','${otherProject}')
         OR catalog->>'revision' IS DISTINCT FROM '1'
      THEN RAISE EXCEPTION 'Project rename or reorder changed an asset reference'; END IF;
    END $reorder$;
    ${resetSession}
    ${projectRevision(3,{...other,position:0})}
    ${callAs(owner,ownerSid)}
    DO $removal$
    DECLARE catalog jsonb:=site_api.s49_file_catalog();
    BEGIN
      IF catalog->'references' IS DISTINCT FROM '{}'::jsonb
         OR catalog->'projectIds' IS DISTINCT FROM jsonb_build_array('${otherProject}')
         OR catalog->'files'->0->>'id' IS DISTINCT FROM '${asset}'
      THEN RAISE EXCEPTION 'Removed project disappeared with its stored asset or retained a visible reference'; END IF;
    END $removal$;
    ${resetSession}
    DO $history$ BEGIN
      IF (SELECT count(*) FROM site_private.s49_file_revisions
          WHERE (site_id,asset_id,slot,request_id)=('${site}'::uuid,'${asset}'::uuid,'project:${project}','${reference}'::uuid))<>1
         OR EXISTS(SELECT FROM site_private.s49_file_operations WHERE request_id='${wrongReference}')
         OR (${referenceEvidence})::jsonb IS DISTINCT FROM jsonb_build_object('assetId','${asset}','revision',1)
         OR (${uploadEvidence})::jsonb IS DISTINCT FROM 'null'::jsonb
         OR EXISTS(SELECT FROM storage.objects)
      THEN RAISE EXCEPTION 'Unexpected project reference persistence'; END IF;
    END $history$;
    ${callAs(worker,workerSid)}
    ${mustDeny}
    ${resetSession}
    UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${workerSid}';
    ${callAs(owner,ownerSid)}
    ${mustDeny}
    ${resetSession}
    UPDATE auth.sessions SET not_after=clock_timestamp()+interval '10 minutes' WHERE id='${workerSid}';
    UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE id='${grant}';
    ${callAs(owner,ownerSid)}
    ${mustDeny}
    ${resetSession}
    ROLLBACK;`));
  assert.deepEqual(exact,{
    authority:{uid:owner,sid:ownerSid,siteId:site,grantId:grant},
    catalog:{siteId:site,projectIds:[],capabilities:{png:true,pdf:true},revision:0,files:[],references:{}},
  });
  assert.equal(sql(`SELECT NOT EXISTS(SELECT FROM site_private.s49_native_runs)
    AND NOT EXISTS(SELECT FROM auth.sessions) AND NOT EXISTS(SELECT FROM site_data.sites)
    AND NOT EXISTS(SELECT FROM site_private.resume_text_revisions)
    AND NOT EXISTS(SELECT FROM site_private.s49_files)
    AND NOT has_function_privilege('authenticated','site_api.s49_file_catalog()','EXECUTE')
    AND NOT has_function_privilege('authenticated','site_api.s49_file_reference(uuid,text,uuid,bigint,text)','EXECUTE');`),'t');
  if(privateText)assert.equal(sql(`SELECT NOT EXISTS(SELECT FROM s49_text_bridge.contexts)
    AND NOT EXISTS(SELECT FROM s49_text_bridge.windows)
    AND NOT has_function_privilege('authenticated','site_api.s49_private_text(text,jsonb)','EXECUTE');`),'t');
  return {validOwner:true,unboundWorkerDenied:true,expiredWorkerDenied:true,revokedGrantDenied:true,fixturesRolledBack:true,
    ...(privateText?{privateText:{closed:true,textOnly:true,fileOnly:true,joint:true,exceptions:true}}:{}),
    projectReference:{stableAfterRenameAndReorder:true,methodIdDenied:true,hiddenAfterRemoval:true,historicalReferenceRetained:true},
    originalWrites:{referenceHistoryMatched:true,uploadWithoutNativeObjectUnconfirmed:true},
    ...(delegated?{delegatedPolicy:{boundCreateAllowed:true,ownerCreateDenied:true,wrongTraceDenied:true,overwriteDenied:true,
      wrongPathDenied:true,pendingReadDenied:true,missingRegistryDenied:true,expiredWorkerDenied:true,fixturesRolledBack:true,
      stockBucketAndRegistry:true,stockInvalidWritesDenied:true},
      registryFixture:{trace,version:nativeVersion,key:site+'/'+asset+'/'+version+'.png',uid:worker}}:{}),
  };
}
