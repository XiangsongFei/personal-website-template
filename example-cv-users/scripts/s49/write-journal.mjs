import assert from 'node:assert/strict';
import {parseReceipt,referenceCommand} from '../../lib/assets/contract.ts';
import {uuid} from '../../lib/business/protocol.mjs';
import {localWorkerRequest} from './first-png.mjs';

const uncertain=new Set(['in-flight','unknown','pending']);
const quotedId=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};
const hex=value=>{
  assert.match(value,/^[a-f0-9]{64}$/);
  return "'"+value+"'";
};

export function originalWriteObservationSql({operation,intent,actor}){
  const scope=`o.site_id=${quotedId(actor.siteId)} AND o.request_id=${quotedId(intent.requestId)}
    AND o.actor_uid=${quotedId(actor.uid)} AND o.actor_sid=${quotedId(actor.sid)}
    AND o.grant_id=${quotedId(actor.grantId)} AND o.fingerprint=${hex(intent.fingerprint)} AND o.kind='${operation}'`;
  const receiptJoin='JOIN site_private.s49_file_receipts r USING (site_id,request_id)';
  if(operation==='reference'){
    const command=referenceCommand({requestId:intent.requestId,slot:intent.slot,assetId:intent.assetId,
      expectedRevision:intent.expectedRevision});
    assert.ok(command);
    const slot="'"+command.slot+"'";
    const asset=command.assetId===null?'NULL::uuid':quotedId(command.assetId);
    const base=command.expectedRevision;
    return `SELECT coalesce((SELECT json_build_object('assetId',r.asset_id,'revision',r.revision)
      FROM site_private.s49_file_operations o ${receiptJoin}
      WHERE ${scope} AND r.state='ready' AND r.asset_id IS NOT DISTINCT FROM ${asset}
      AND r.revision IN (${base},${base}::bigint+1)
      AND (SELECT v.asset_id FROM site_private.s49_file_revisions v
        WHERE v.site_id=o.site_id AND v.slot=${slot} AND v.revision<=r.revision
        ORDER BY v.revision DESC LIMIT 1) IS NOT DISTINCT FROM ${asset}
      AND (r.revision=${base} OR EXISTS(SELECT FROM site_private.s49_file_revisions v
        JOIN site_private.s49_file_audit a ON (a.site_id,a.revision,a.request_id)=(v.site_id,v.revision,v.request_id)
        WHERE (v.site_id,v.revision,v.request_id,v.slot)=(o.site_id,r.revision,o.request_id,${slot})))), 'null'::json);`;
  }
  assert.ok(Number.isSafeInteger(intent.size)&&intent.size>0);
  return `SELECT coalesce((SELECT json_build_object('assetId',f.asset_id,'nativeVersion',n.native_version,'sha256',f.sha256)
    FROM site_private.s49_file_operations o ${receiptJoin}
    JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(o.site_id,o.asset_id)
    JOIN site_private.s49_native_permits p ON (p.site_id,p.prepare_key,p.asset_id)=(o.site_id,o.request_id,o.asset_id)
    JOIN site_private.s49_native_creations n ON n.permit_id=p.id
    JOIN site_private.s49_ready_files ready ON (ready.site_id,ready.asset_id,ready.native_version)=(f.site_id,f.asset_id,n.native_version)
    JOIN storage.objects obj ON obj.bucket_id='users-site-assets-private' AND obj.version=n.native_version::text
      AND obj.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||
        (CASE WHEN f.kind IN ('avatar','image') THEN '.png' ELSE '.pdf' END)
      AND obj.archived_at IS NULL AND NOT obj.is_delete_marker
      AND obj.xmin::text=(n.registry_xid::text::numeric%4294967296)::text
    WHERE ${scope} AND r.state='ready' AND r.asset_id=f.asset_id
      AND f.sha256=${hex(intent.digest)} AND f.byte_size=${intent.size} AND ready.verifier_sha256=f.sha256
      AND pg_xact_status(n.registry_xid)='committed'), 'null'::json);`;
}

export function createWriteJournal({origin,budget,readOnly,saveEvidence,readHttp=localWorkerRequest}){
  const evidence=[];
  let since=0;
  let credentialFor;
  return {
    setCredentials(resolve){credentialFor=resolve;},
    beginCase(){since=evidence.length;},
    observeWrite({operation,actor,intent}){
      if(evidence.some(row=>uncertain.has(row.state)))throw Error('S49_WRITE_OUTCOME_UNCONFIRMED');
      assert.ok(operation==='upload'||operation==='reference');
      const {siteId,uid,sid,grantId}=actor;
      const {requestId,fingerprint,digest,size,slot,assetId,expectedRevision}=intent;
      const row={operation,actor:{siteId,uid,sid,grantId},
        intent:{requestId,fingerprint,digest,size,slot,assetId,expectedRevision},state:'in-flight'};
      evidence.push(row);
      saveEvidence('writeIntents',evidence);
      return state=>{
        row.state=state;
        saveEvidence('writeIntents',evidence);
      };
    },
    async reconcile(error){
      const opened=evidence.slice(since);
      const latest=opened.at(-1);
      const pending=opened.find(row=>uncertain.has(row.state))??(latest?.state==='ready'?latest:undefined);
      const result={state:pending?'UNKNOWN':'NO_EFFECT_DISPATCH',trigger:error.code??error.name};
      if(pending){
        const {actor,intent,operation}=pending;
        Object.assign(result,{operation,request:intent.requestId,site:actor.siteId});
        try{
          budget.take('independentSqlObservations');
          result.database=JSON.parse(readOnly(originalWriteObservationSql(pending)));
          const headers=credentialFor?.(actor);
          if(headers){
            const response=await readHttp(origin,'/api/files/operations/'+intent.requestId,{headers});
            result.http=response.status;
            const receipt=response.status===200?parseReceipt(JSON.parse(response.body.toString('utf8')),intent.requestId):undefined;
            if(receipt)result.httpReceiptState=receipt.state;
            if(receipt?.state==='ready'&&result.database&&
              (receipt.assetId??null)===(result.database.assetId??null)&&receipt.revision===result.database.revision)
              result.state='COMMITTED_ORIGINAL_KEY';
          }
        }catch(observationError){result.observationError=observationError.code??observationError.name;}
      }
      saveEvidence('writeReconciliation',result);
      return result;
    },
  };
}
