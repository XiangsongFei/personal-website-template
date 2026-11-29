// These statements execute only inside the existing closed-catalog rollback.
export function textBridgeReview({site,run,owner,ownerSid,worker,workerSid,grant,callAs,resetSession,project}){
  const allowed=(sql,condition)=>`DO $case$ DECLARE reply jsonb; BEGIN
    reply:=${sql}; IF NOT coalesce(${condition},false) THEN RAISE EXCEPTION 'Invalid matrix reply: %',reply; END IF;
  END $case$;`;
  const denied=(sql,state='42501')=>`DO $case$ BEGIN
    BEGIN PERFORM ${sql}; RAISE EXCEPTION 'Unexpected matrix permission';
    EXCEPTION WHEN SQLSTATE '${state}' THEN NULL; END;
  END $case$;`;
  const mine="site_api.s49_private_text('get_my_site','{}')";
  const files='site_api.s49_file_catalog()';
  const preview="site_api.s49_private_text('read_resume_text_preview','{}')";
  const read=(scope,siteId=site)=>`site_api.s49_private_text('read_resume_text',jsonb_build_object('target','${siteId}','section_key','${scope}'))`;
  const projectCommand=`jsonb_build_object('siteId','${site}','section','projects','requestId',
    'ec6c6da5-c60b-42cc-9aa7-3917c323647e','expectedRevision',0,'content',
    '{"entries":[{"id":"${project}","position":0,"translations":{"zh":{"title":"Map"},"en":{"title":"Map"}},"methods":{"zh":[],"en":[]}}]}'::jsonb)`;
  const save=(content=projectCommand)=>`site_api.s49_private_text('save_resume_text',jsonb_build_object('input',${content},'canonical',(${content})::text))`;
  return `
    ${callAs(owner,ownerSid)}
    ${denied(mine)}
    ${denied('site_api.get_my_site()','PT503')}
    ${denied(files)}
    ${resetSession}
    ALTER TABLE site_private.business_runtime DROP CONSTRAINT business_runtime_proof_verifier_ready_check;
    ALTER TABLE site_private.resume_text_runtime DROP CONSTRAINT resume_text_runtime_enabled_check;
    UPDATE site_private.business_runtime SET enabled=true,proof_verifier_ready=true;
    UPDATE site_private.resume_text_runtime SET enabled=true;
    UPDATE site_private.text_publication_runtime SET write_enabled=true;
    GRANT EXECUTE ON FUNCTION site_api.read_resume_text(uuid,text),site_api.save_resume_text(jsonb,text),site_api.s49_file_catalog() TO authenticated;
    ${callAs(owner,ownerSid)}
    ${allowed(`site_api.read_resume_text('${site}','projects')`,"reply->>'revision'='0'")}
    ${denied(files)}
    ${denied(mine)}
    ${resetSession}
    SAVEPOINT legacy_save;
    ${callAs(owner,ownerSid)}
    ${allowed(`site_api.save_resume_text(${projectCommand},(${projectCommand})::text)`,"reply->>'state'='saved'")}
    ${resetSession}
    ROLLBACK TO legacy_save;
    UPDATE site_private.resume_text_runtime SET enabled=false;
    UPDATE site_private.text_publication_runtime SET write_enabled=false;
    UPDATE site_private.business_runtime SET enabled=false,proof_verifier_ready=false;
    ALTER TABLE site_private.resume_text_runtime ADD CONSTRAINT resume_text_runtime_enabled_check CHECK(NOT enabled);
    ALTER TABLE site_private.business_runtime ADD CONSTRAINT business_runtime_proof_verifier_ready_check CHECK(NOT proof_verifier_ready);
    REVOKE EXECUTE ON FUNCTION site_api.read_resume_text(uuid,text),site_api.save_resume_text(jsonb,text) FROM authenticated;

    GRANT EXECUTE ON FUNCTION site_api.s49_private_text(text,jsonb) TO authenticated;
    ${callAs(owner,ownerSid)}
    ${allowed(files,`reply->>'siteId'='${site}'`)}
    ${denied(mine)}
    ${resetSession}
    INSERT INTO s49_text_bridge.windows VALUES ('${run}');
    INSERT INTO site_data.section_state(site_id,section_key) VALUES ('${site}','introduction');
    DO $intro$
    DECLARE operation uuid; payload jsonb:='{"schema_version":1,"entries":[]}';
    BEGIN
      INSERT INTO site_private.operation_requests(site_id,actor_auth_user_id,actor_session_id,operation,request_id,
        payload_digest,state,result_schema_version,result,expires_at)
        VALUES('${site}','${owner}','${ownerSid}','create_site',gen_random_uuid(),
          repeat('c',64),'succeeded',1,jsonb_build_object('site_id','${site}'),clock_timestamp()+interval '5 minutes') RETURNING id INTO operation;
      INSERT INTO site_data.draft_revisions(site_id,site_revision,section_key,section_revision,schema_version,
        payload,digest,actor_auth_user_id,operation_id)
        VALUES('${site}',0,'introduction',0,1,payload,
          encode(extensions.digest(convert_to(payload::text,'UTF8'),'sha256'),'hex'),'${owner}',operation);
    END $intro$;
    ${callAs(owner,ownerSid)}
    ${allowed(mine,`reply->'site'->>'id'='${site}'`)}
    ${allowed(read('site-text'),"reply->>'revision'='0'")}
    ${allowed(save(),"reply->>'state'='saved' AND reply->'snapshot'->>'revision'='1'")}
    ${allowed(save(),"reply->>'state'='saved' AND reply->'snapshot'->>'revision'='1'")}
    ${allowed(files,`reply->'projectIds'=jsonb_build_array('${project}')`)}
    ${allowed(preview,`reply->>'siteId'='${site}' AND reply->'introduction'->>'draft_revision'='0'
      AND jsonb_array_length(reply->'sections')=9 AND reply->'sections' @> '[{"section":"projects","revision":1}]'`)}
    ${denied(read('projects','8ef25811-7356-4d42-9625-004676d8c56d'))}
    ${denied(save(`(${projectCommand} || '{"section":"skills"}'::jsonb)`))}
    ${denied("site_api.s49_private_text('publish_site','{}')")}
    ${denied('site_api.get_my_site()','PT503')}
    ${resetSession}
    SET LOCAL ROLE anon;
    ${denied(mine)}
    ${denied(preview)}
    ${resetSession}
    ${callAs(worker,workerSid)}
    ${denied(mine)}
    ${resetSession}

    SAVEPOINT bridge_expiry;
    UPDATE auth.sessions SET not_after=clock_timestamp()-interval '1 second' WHERE id='${ownerSid}';
    ${callAs(owner,ownerSid)}
    ${denied(mine)}
    ${denied(files)}
    ${denied(save())}
    ${resetSession}
    ROLLBACK TO bridge_expiry;
    SAVEPOINT bridge_revocation;
    UPDATE site_private.business_session_grants SET revoked_at=clock_timestamp(),reason='user_logout' WHERE id='${grant}';
    ${callAs(owner,ownerSid)}
    ${denied(mine)}
    ${denied(files)}
    ${denied(save())}
    ${resetSession}
    ROLLBACK TO bridge_revocation;
    SAVEPOINT bridge_close;
    DELETE FROM s49_text_bridge.windows WHERE run_id='${run}';
    UPDATE site_private.s49_native_runs SET closed_at=clock_timestamp() WHERE id='${run}';
    ${callAs(owner,ownerSid)}
    ${denied(mine)}
    ${denied(files)}
    ${resetSession}
    ROLLBACK TO bridge_close;
    DO $isolated$ BEGIN
      IF (SELECT count(*) FROM site_private.resume_text_revisions)<>1
        OR (SELECT count(*) FROM site_private.resume_text_receipts)<>1
        OR EXISTS(SELECT FROM site_private.resume_text_revisions WHERE section<>'projects')
        OR EXISTS(SELECT FROM s49_text_bridge.contexts)
      THEN RAISE EXCEPTION 'Unexpected text bridge mutation'; END IF;
    END $isolated$;
    DELETE FROM s49_text_bridge.windows WHERE run_id='${run}';
    REVOKE EXECUTE ON FUNCTION site_api.s49_private_text(text,jsonb) FROM authenticated;
  `;
}
