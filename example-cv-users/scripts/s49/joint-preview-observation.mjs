import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';

const id=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};
const imageSha=createHash('sha256').update(fixturePng).digest('hex');

export function jointPreviewObservation({stage,readOnly,saveEvidence}){
  const [owner]=stage.qualification.owners;
  const observe=statement=>{
    stage.budget.take('independentSqlObservations');
    return JSON.parse(readOnly(statement));
  };
  const site=id(owner.siteId);
  return async function check({revision,projects,titles,image}){
    const intent=stage.textIntents[revision-1];
    assert.ok(intent);
    assert.equal(intent.basis,revision-1);
    assert.equal(intent.site,owner.siteId);
    const record=observe(`SELECT json_build_object(
      'revision',p.revision,'content',p.content,'request',r.request_id,'digest',r.digest,'actor',r.actor_uid,'session',r.actor_sid,
      'identities',(SELECT jsonb_agg(i.record_id ORDER BY i.record_id) FROM site_private.resume_text_record_ids i
        WHERE i.site_id=p.site_id AND i.section='projects' AND i.record_scope='row'),
      'image',(SELECT jsonb_build_object('asset',f.asset_id,'revision',v.revision,'slot',v.slot,'key',receipt.request_id,
        'length',f.byte_size,'sha256',f.sha256,'version',o.version,'state',receipt.state)
        FROM site_private.s49_file_revisions v
        JOIN site_private.s49_files f ON (f.site_id,f.asset_id)=(v.site_id,v.asset_id)
        JOIN site_private.s49_ready_files ready ON (ready.site_id,ready.asset_id)=(f.site_id,f.asset_id)
        JOIN site_private.s49_file_receipts receipt ON (receipt.site_id,receipt.request_id)=(v.site_id,v.request_id)
        JOIN storage.objects o ON o.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.png'
          AND o.bucket_id='users-site-assets-private' AND ready.native_version::text=o.version
        WHERE v.site_id=p.site_id AND v.slot='project:'||${id(projects.at(-1))}::text
          AND NOT o.is_delete_marker AND o.archived_at IS NULL ORDER BY v.revision DESC LIMIT 1))
      FROM site_private.resume_text_revisions p JOIN site_private.resume_text_receipts r USING(site_id,section,request_id)
      WHERE p.site_id=${site} AND p.section='projects' AND p.revision=${revision};`);
    assert.equal(record.revision,revision);
    assert.deepEqual(record.identities,projects.slice().sort());
    assert.deepEqual(record.content.entries.map(e=>[e.id,e.translations.zh.title,e.translations.en.title]),
      projects.map((value,i)=>[value,titles[i].zh,titles[i].en]));
    assert.deepEqual([record.request,record.digest,record.actor,record.session],[intent.requestId,intent.digest,owner.uid,owner.sid]);
    if(image){
      assert.ok([record.image?.asset,record.image?.version,record.image?.key].every(uuid));
      assert.equal(record.image.slot,'project:'+projects.at(-1));
      assert.equal(record.image.length,fixturePng.length);
      assert.equal(record.image.sha256,imageSha);
      assert.equal(record.image.state,'ready');
    }else assert.equal(record.image,null);
    saveEvidence('jointProjectRevision'+revision,record);
    return record.image;
  };
}

export function checkPreviewReferences({stage,readOnly,saveEvidence,projects}){
  const site=id(stage.qualification.owners[0].siteId);
  stage.budget.take('independentSqlObservations');
  const proof=JSON.parse(readOnly(`SELECT json_build_object(
    'projectTextRevision',(SELECT max(revision) FROM site_private.resume_text_revisions
      WHERE site_id=${site} AND section='projects'),
    'references',(SELECT json_agg(json_build_object('revision',v.revision,'slot',v.slot,'asset',v.asset_id,
      'request',v.request_id,'receipt',r.state,'receiptRevision',r.revision,'auditRevision',a.revision) ORDER BY v.revision)
      FROM site_private.s49_file_revisions v LEFT JOIN site_private.s49_file_receipts r USING(site_id,request_id)
      LEFT JOIN site_private.s49_file_audit a USING(site_id,request_id) WHERE v.site_id=${site}),
    'objects',(SELECT jsonb_object_agg(f.asset_id,jsonb_build_object('version',o.version,'bytes',f.byte_size,'sha256',f.sha256))
      FROM site_private.s49_files f JOIN site_private.s49_ready_files ready USING(site_id,asset_id)
      JOIN storage.objects o ON o.bucket_id='users-site-assets-private'
        AND o.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.png'
        AND ready.native_version::text=o.version
      WHERE f.site_id=${site} AND NOT o.is_delete_marker AND o.archived_at IS NULL));`));
  assert.equal(proof.projectTextRevision,2);
  assert.deepEqual(proof.references.map(row=>[row.revision,row.slot,row.asset,row.receipt,row.receiptRevision,row.auditRevision]),[
    [projects.image.revision,projects.image.slot,projects.image.asset,'ready',projects.image.revision,projects.image.revision],
    [2,'avatar',stage.png.asset,'ready',2,2],
    [3,'avatar',null,'ready',3,3],
  ]);
  assert.ok(proof.references.every(row=>uuid(row.request)));
  assert.equal(new Set(proof.references.map(row=>row.request)).size,3);
  assert.deepEqual(Object.keys(proof.objects).sort(),[projects.image.asset,stage.png.asset].sort());
  for(const object of Object.values(proof.objects)){
    assert.ok(uuid(object.version));
    assert.equal(object.bytes,fixturePng.length);
    assert.equal(object.sha256,imageSha);
  }
  assert.equal(proof.objects[projects.image.asset].version,projects.image.version);
  saveEvidence('jointPreviewReferences',proof);
}

export function reconcileProjectIntents(stage,readOnly){
  const pending=stage.textIntents.filter(row=>!row.rejected);
  if(!pending.length)return [];
  const keys=pending.map(row=>id(row.requestId)).join(',');
  stage.budget.take('independentSqlObservations');
  const rows=JSON.parse(readOnly(`SELECT coalesce(json_agg(json_build_object(
    'site',r.site_id,'requestId',r.request_id,'basis',r.basis_revision,'digest',r.digest,'revision',r.revision)), '[]')
    FROM site_private.resume_text_receipts r WHERE section='projects' AND request_id IN (${keys});`));
  return pending.map(intent=>{
    const actual=rows.find(row=>row.site===intent.site&&row.requestId===intent.requestId);
    return {...intent,state:actual&&actual.basis===intent.basis&&actual.digest===intent.digest?'saved':'UNKNOWN'};
  });
}
