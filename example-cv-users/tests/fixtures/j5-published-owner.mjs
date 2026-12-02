import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {prepareIntroduction} from '../../lib/editor/introduction-dto.ts';
import {textCommand,textCommandDigest} from '../../lib/editor/resume-text.ts';
import {createShareToken,shareFingerprint,tokenDigest} from '../../lib/pdf-share/contract.ts';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {literal} from '../../scripts/j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../../scripts/j1-a/target.mjs';
import {j5CatalogFence,j5SceneId,j5SourceInputs} from '../../scripts/j5/native-target.mjs';
import {j6aCatalogFence,j6aSceneId,j6aSourceInputs} from '../../scripts/j6/native-target.mjs';

const name='j5_dev_owner_baseline';
const signature='site_api.'+name+'(uuid,text,jsonb,text)';
const publication='site_api.s411_owner_publication(uuid,text,jsonb)';
const share='site_api.s411_share_owner(text,text,text)';
const id=value=>{
  assert.ok(uuid(value));
  return literal(value)+'::uuid';
};

// Development-only harness for the frozen Introduction and publication
// transactions. The only publication it can dispatch is Alice's initial one.
export function j5PublishedOwnerFixture({run,identity,sql,charge,persist,releasePreparation=false}){
  assert.equal(typeof releasePreparation,'boolean');
  const inputs=(releasePreparation?j6aSourceInputs:j5SourceInputs)(run);
  const key=label=>(releasePreparation?j6aSceneId:j5SceneId)(run,'baseline/'+label);
  const requestKey=key('publish'),alice=id(inputs.accounts.alice.uid);
  const scope=(releasePreparation?j6aCatalogFence:j5CatalogFence)({run,identity});
  const transaction=body=>{
    charge({sql:1});
    return sql('BEGIN;\n'+scope+'\n'+body+'\nCOMMIT;').trim();
  };
  const observe=query=>{
    charge({sql:1});
    return sql('BEGIN READ ONLY;\n'+scope+'\n'+query+'\nROLLBACK;').trim();
  };
  return {
    install(){
      transaction(`
        CREATE FUNCTION site_api.${name}(target uuid,action text,command jsonb,canonical text)
        RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $fn$
        DECLARE result jsonb; current_publication jsonb;
        BEGIN
          IF target IS NULL OR NOT EXISTS(SELECT FROM site_private.j5_restore_runtime WHERE singleton AND enabled)
            ${releasePreparation?"OR action NOT IN ('save','save-section')":''}
          THEN RAISE insufficient_privilege; END IF;
          PERFORM pg_advisory_xact_lock_shared(3410,1);
          INSERT INTO site_private.j5_workspace_contexts VALUES (pg_backend_pid(),pg_current_xact_id(),target);
          PERFORM s49_text_bridge.enter(target);
          IF site_private.request_uid() IS DISTINCT FROM ${alice} OR NOT site_private.s410_site_granted(target)
          THEN RAISE insufficient_privilege; END IF;
          IF action='save' THEN
            result:=site_api.save_text_draft(target,command,canonical);
          ELSIF action='save-section' AND command->>'siteId'=target::text THEN
            result:=site_api.save_resume_text(command,canonical);
          ELSIF action='reference' AND command->>'slot' IN ('avatar','project:'||(command->>'projectId')) THEN
            result:=site_api.s49_file_reference((command->>'requestId')::uuid,command->>'slot',
              (command->>'assetId')::uuid,(command->>'expectedRevision')::bigint,canonical);
          ELSIF action='share' AND command?'raw' THEN
            result:=site_api.s411_share_owner('submit',command->>'raw',canonical);
          ELSIF action='publish' AND command IS NULL AND canonical IS NULL THEN
            current_publication:=site_api.s411_owner_publication(target,'status',NULL);
            IF (current_publication->>'revision')::bigint IS DISTINCT FROM 0
              OR current_publication->>'verifiedOrigin' IS DISTINCT FROM 'https://s49-acceptance-alice.sites.example.test'
            THEN RAISE insufficient_privilege; END IF;
            result:=site_api.s411_owner_publication(target,'submit',jsonb_build_object('action','publish',
              'requestId',${id(requestKey)},'publicationRevision',0,'snapshotId',NULL,
              'expected',current_publication->'savedBasis'));
          ELSE RAISE insufficient_privilege; END IF;
          IF NOT site_private.s410_site_granted(target) THEN RAISE insufficient_privilege; END IF;
          PERFORM s49_text_bridge.finish();
          DELETE FROM site_private.j5_workspace_contexts c
            WHERE (c.pid,c.xid,c.site_id)=(pg_backend_pid(),pg_current_xact_id(),target);
          IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
          RETURN result;
        END;
        $fn$;
        ALTER FUNCTION ${signature} OWNER TO ecv_s3_command_writer;
        REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,authenticator,service_role;`);
    },
    connect(owner,socketPath){
      assert.equal(owner.uid,inputs.accounts.alice.uid);
      const socket=assertSocketIdentity(socketPath);
      const target=id(owner.siteId),sid=id(owner.sid),grant=id(owner.grantId);
      let published=false;
      let opened=false;
      let shareOpen=false;
      let shareOriginal;
      const call=async(action,command=null,canonical=null)=>{
        assert.ok(!releasePreparation||['save','save-section'].includes(action));
        assertSocketIdentity(socketPath,socket);
        const requestId=action==='publish'?requestKey:action==='share'?JSON.parse(command.raw).key:
          command.request_id??command.requestId;
        assert.ok(uuid(requestId));
        const original={action,requestId,siteId:owner.siteId,ownerUid:owner.uid,ownerSid:owner.sid,
          wireSHA256:sha256(JSON.stringify([command,canonical]))};
        charge({rpc:1,nativeWrites:1});
        persist({...original,state:'dispatching'});
        let result;
        try{result=await unixRpc(socketPath,name,{target:owner.siteId,action,command,canonical},owner.token);}
        catch(error){persist({...original,state:'UNKNOWN'});throw error;}
        persist({...original,state:result.status===200?'acknowledged':result.status>=500?'UNKNOWN':'rejected',status:result.status});
        assert.equal(result.status,200,'J5_NATIVE_BASELINE_'+action+' '+JSON.stringify(result.body));
        return result.body;
      };
      return {
        open(){
          assert.ok(!opened);
          transaction('GRANT EXECUTE ON FUNCTION '+signature+' TO authenticated;');
          opened=true;
        },
        async introduction(current,text){
          assert.ok(opened);
          const {basis,material}=current;
          const requestId=key('introduction/'+basis.introduction);
          const {body:{command},digest}=prepareIntroduction({state:'ready',siteId:owner.siteId,revision:basis.introduction,
            record:material.introduction.entries[0]??null},text,requestId);
          const canonical=JSON.stringify({operation:'save_text_draft',...command});
          const result=await call('save',command,canonical);
          assert.equal(result.changed,true);
          assert.equal(Number(result.draft_revision),basis.introduction+1);
          charge({keyReads:1});
          assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.operation_requests r
            JOIN site_data.draft_revisions d ON (d.site_id,d.site_revision)=(r.site_id,(r.result->>'draft_revision')::bigint)
            WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id)=(${target},${alice},${sid},${id(requestId)})
              AND r.operation='save_text_draft' AND r.state='succeeded' AND r.payload_digest=${literal(await digest)}
              AND d.payload=${literal(JSON.stringify(command.payload))}::jsonb);`),'t');
          persist({action:'introduction',requestId,state:'persisted'});
        },
        async section(section,expectedRevision,content){
          assert.ok(opened);
          const requestId=key('section/'+section+'/'+expectedRevision);
          const command=textCommand({siteId:owner.siteId,requestId,section,expectedRevision,content});
          const result=await call('save-section',command,JSON.stringify(command));
          assert.deepEqual([result.state,result.requestId,result.snapshot.revision],['saved',requestId,expectedRevision+1]);
          charge({keyReads:1});
          assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.resume_text_receipts r
            JOIN site_private.resume_text_revisions d USING(site_id,section,request_id,revision)
            WHERE (r.site_id,r.section,r.actor_uid,r.actor_sid,r.request_id)=
              (${target},${literal(section)},${alice},${sid},${id(requestId)})
              AND r.digest=${literal(await textCommandDigest(command))} AND r.basis_revision=${expectedRevision}
              AND d.content=${literal(JSON.stringify(command.content))}::jsonb);`),'t');
          persist({action:'section',section,requestId,state:'persisted'});
        },
        async reference(expectedRevision,slot,assetId,projectId){
          assert.ok(opened);
          const requestId=key('reference/'+expectedRevision),command={requestId,slot,assetId,projectId,expectedRevision};
          const digest=sha256(JSON.stringify(['reference',slot,assetId,expectedRevision]));
          const result=await call('reference',command,digest);
          assert.deepEqual(result,{requestId,...(assetId===null?{}:{assetId}),state:'ready',revision:expectedRevision+1});
          charge({keyReads:1});
          assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.s49_file_operations o
            JOIN site_private.s49_file_receipts r USING(site_id,request_id)
            JOIN site_private.s49_file_revisions v USING(site_id,request_id,revision)
            WHERE (o.site_id,o.actor_uid,o.actor_sid,o.request_id)=(${target},${alice},${sid},${id(requestId)})
              AND o.fingerprint=${literal(digest)} AND r.state='ready'
              AND v.slot=${literal(slot)} AND v.asset_id IS NOT DISTINCT FROM ${assetId===null?'NULL::uuid':id(assetId)});`),'t');
          persist({action:'reference',slot,requestId,state:'persisted'});
        },
        async publish(){
          assert.ok(opened&&!published);
          charge({publicationGrants:1});
          transaction(`
            DO $arm$ BEGIN
              IF EXISTS(SELECT FROM site_private.s411_publication_grants)
                OR NOT EXISTS(SELECT FROM site_private.s411_publication_runtime WHERE singleton AND NOT enabled)
                OR NOT EXISTS(SELECT FROM site_private.text_publication_runtime WHERE singleton
                  AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
                OR NOT EXISTS(SELECT FROM s49_text_bridge.windows WHERE run_id=${id(inputs.workspaceRunId)})
                OR has_function_privilege('authenticated',${literal(publication)},'EXECUTE')
              THEN RAISE insufficient_privilege; END IF;
              UPDATE site_data.site_domains SET state='active',verified_at=clock_timestamp()
                WHERE site_id=${target} AND kind='test' AND state='reserved' AND is_primary
                  AND hostname_normalized='s49-acceptance-alice.sites.example.test';
              IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
              WITH wall(at) AS (SELECT clock_timestamp())
              INSERT INTO site_private.s411_publication_grants(site_id,owner_uid,owner_sid,business_grant_id,opened_at,expires_at)
                SELECT ${target},${alice},${sid},${grant},at,at+interval '45 seconds' FROM wall;
              UPDATE site_private.s411_publication_runtime SET enabled=true WHERE singleton;
            END $arm$;`);
          let response;
          try{response=await call('publish');}
          finally{
            transaction(`UPDATE site_private.s411_publication_runtime SET enabled=false WHERE singleton;
              UPDATE site_private.s411_publication_grants SET revoked_at=clock_timestamp()
                WHERE (site_id,owner_uid,owner_sid,business_grant_id)=(${target},${alice},${sid},${grant})
                  AND revoked_at IS NULL;`);
          }
          assert.equal(response.state,'confirmed');
          assert.deepEqual([response.receipt.requestId,response.receipt.pointer.revision],[requestKey,1]);
          const snapshotId=id(response.receipt.pointer.snapshotId);
          charge({keyReads:1});
          assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.operation_requests r
            JOIN site_data.site_publications p ON p.site_id=r.site_id
            JOIN site_data.published_snapshots s ON (s.site_id,s.id)=(p.site_id,p.snapshot_id)
            JOIN site_private.publication_outbox o ON (o.site_id,o.operation_id)=(r.site_id,r.id)
            WHERE (r.site_id,r.actor_auth_user_id,r.actor_session_id,r.request_id)=(${target},${alice},${sid},${id(requestKey)})
              AND r.operation='publish_site' AND r.state='succeeded' AND r.result=${literal(JSON.stringify(response.receipt))}::jsonb
              AND (p.state,p.snapshot_id,p.publication_revision)=('published',${snapshotId},1));`),'t');
          published=true;
          persist({action:'publish',requestId:requestKey,state:'persisted',pointer:response.receipt.pointer});
          return response.receipt.pointer;
        },
        async provisionShare(file){
          assert.ok(opened&&published&&!shareOpen&&file.kind==='pdf-en');
          const scopedGrant=`(site_id,owner_uid,owner_sid,grant_id)=(${target},${alice},${sid},${grant})`;
          charge({shareGrants:1});
          transaction(`
            DO $arm$ BEGIN
              IF EXISTS(SELECT FROM site_private.pdf_share_grants)
                OR NOT EXISTS(SELECT FROM site_private.pdf_share_runtime WHERE singleton AND NOT owner_enabled AND NOT reader_enabled)
                OR has_function_privilege('authenticated',${literal(share)},'EXECUTE')
              THEN RAISE insufficient_privilege; END IF;
              WITH wall(at) AS (SELECT clock_timestamp())
              INSERT INTO site_private.pdf_share_grants(site_id,owner_uid,owner_sid,grant_id,granted_at,expires_at)
                SELECT ${target},${alice},${sid},${grant},at,at+interval '4 minutes' FROM wall;
              UPDATE site_private.pdf_share_runtime SET owner_enabled=true WHERE singleton;
            END $arm$;
            GRANT EXECUTE ON FUNCTION ${share} TO ecv_s3_command_writer;`);
          shareOpen=true;
          const command={action:'create',key:key('share-create'),assetId:file.assetId,version:file.nativeVersion,
            digest:await tokenDigest(createShareToken()),expiry:{minutes:5},memo:'J5 isolated comparison'};
          shareOriginal=command.key;
          const fingerprint=await shareFingerprint(command);
          let receipt;
          try{receipt=await call('share',{raw:JSON.stringify(command)},fingerprint);}
          finally{transaction('UPDATE site_private.pdf_share_runtime SET owner_enabled=false WHERE singleton;');}
          assert.deepEqual([receipt.state,receipt.key,receipt.share.id,receipt.share.version],
            ['committed',command.key,file.assetId,file.nativeVersion]);
          charge({keyReads:1});
          assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.pdf_share_receipts r
            JOIN site_private.pdf_shares s ON (s.site_id,s.id)=(r.site_id,r.share_id)
            WHERE (r.site_id,r.owner_uid,r.owner_sid,r.grant_id)=(${target},${alice},${sid},${grant})
              AND r.request_id=${id(command.key)} AND r.fingerprint=${literal(fingerprint)}
              AND (s.asset_id,s.native_version,s.file_sha256)=(${id(file.assetId)},${id(file.nativeVersion)},${literal(file.sha256)})
              AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp());`),'t');
          persist({action:'share',requestId:command.key,state:'persisted',assetId:file.assetId,nativeVersion:file.nativeVersion});
          return async ()=>{
            assert.ok(shareOpen);
            transaction(`UPDATE site_private.pdf_share_runtime SET owner_enabled=true WHERE singleton AND NOT reader_enabled;`);
            const request={action:'revoke',key:key('share-revoke'),shareId:receipt.share.shareId};
            try{
              const result=await call('share',{raw:JSON.stringify(request)},await shareFingerprint(request));
              assert.ok(result.state==='committed'&&result.share.revokedAt);
              charge({keyReads:1});
              assert.equal(observe(`SELECT EXISTS(SELECT FROM site_private.pdf_share_receipts r
                JOIN site_private.pdf_shares s ON (s.site_id,s.id)=(r.site_id,r.share_id)
                WHERE r.site_id=${target} AND r.request_id=${id(request.key)} AND r.action='revoke'
                  AND s.id=${id(request.shareId)} AND s.revoked_at IS NOT NULL);`),'t');
              persist({action:'revoke-share',requestId:request.key,state:'persisted'});
            }finally{
              transaction(`UPDATE site_private.pdf_share_runtime SET owner_enabled=false WHERE singleton;
                UPDATE site_private.pdf_share_grants SET revoked_at=clock_timestamp() WHERE ${scopedGrant} AND revoked_at IS NULL;
                REVOKE EXECUTE ON FUNCTION ${share} FROM ecv_s3_command_writer;`);
              shareOpen=false;
            }
          };
        },
        close(){
          if(shareOpen){
            transaction(`UPDATE site_private.pdf_share_runtime SET owner_enabled=false WHERE singleton;
            UPDATE site_private.pdf_share_grants SET revoked_at=clock_timestamp()
              WHERE (site_id,owner_uid,owner_sid,grant_id)=(${target},${alice},${sid},${grant}) AND revoked_at IS NULL;
            ${shareOriginal?`UPDATE site_private.pdf_shares s SET revoked_at=clock_timestamp()
              FROM site_private.pdf_share_receipts r
              WHERE (s.site_id,s.id)=(r.site_id,r.share_id) AND (r.site_id,r.request_id)=(${target},${id(shareOriginal)})
                AND r.action='create' AND s.owner_uid=${alice} AND s.revoked_at IS NULL;`:''}
            REVOKE EXECUTE ON FUNCTION ${share} FROM ecv_s3_command_writer;`);
            persist({action:'close-share',state:'gate-closed'});
          }
          shareOpen=false;
          if(opened)transaction('REVOKE EXECUTE ON FUNCTION '+signature+' FROM authenticated;');
          opened=false;
        },
      };
    },
  };
}
