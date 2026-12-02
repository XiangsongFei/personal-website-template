import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {uuid} from '../../lib/business/protocol.mjs';
import {fixturePng} from '../../tests/fixtures/private-assets.mjs';
import {localWorkerRequest} from './first-png.mjs';

const id=value=>{
  assert.ok(uuid(value));
  return "'"+value+"'::uuid";
};

// Provision only existing-project test data in the new closed target.
// Uploads, file references and reads still use the real Owner evidence path.
export function prepareProjectFixtures(sql,owners){
  assert.equal(owners.length,2);
  return owners.map(({siteId,uid})=>{
    const project=randomUUID(),method=randomUUID(),request=randomUUID();
    const content={entries:[{id:project,position:0,translations:{zh:{title:'项目图片验收'},en:{title:'Project image fixture'}},
      methods:{zh:[{id:method,position:0,value:'Fixture'}],en:[]}}]};
    const observed=sql(`INSERT INTO site_private.resume_text_revisions(site_id,section,revision,content,actor_uid,request_id)
      SELECT s.id,'projects',1,$fixture$${JSON.stringify(content)}$fixture$::jsonb,s.owner_auth_user_id,${id(request)}
      FROM site_data.sites s WHERE (s.id,s.owner_auth_user_id)=(${id(siteId)},${id(uid)})
        AND current_database()='ecv_s49_r02' AND inet_server_addr() IS NULL
        AND NOT EXISTS(SELECT FROM site_private.s49_native_runs)
        AND EXISTS(SELECT FROM site_private.text_publication_runtime
          WHERE singleton AND NOT write_enabled AND NOT public_read_enabled AND NOT outbox_enabled)
        AND NOT EXISTS(SELECT FROM site_private.resume_text_revisions WHERE site_id=s.id)
      RETURNING site_id;`);
    assert.equal(observed,siteId,'S49_PROJECT_FIXTURE_TARGET');
    return {siteId,project,method};
  });
}

export async function verifyProjectImage({stage,readOnly,saveEvidence}){
  const {aliceBrowser:browser,ownerHeaders,usersWorker,budget,projects:[alice,bob]}=stage;
  const {origin}=usersWorker;
  const name='项目验收图片.png';
  const fileRow='[...document.querySelectorAll(".private-assets-list li")].find(e=>e.querySelector("strong")?.textContent===arguments[0])';
  const ready='return Boolean('+fileRow+'?.querySelector("button[aria-haspopup=dialog]"))';
  await browser.attach('添加图片',fixturePng,name,'image/png');
  await browser.ready(ready,name);
  const listing=await localWorkerRequest(origin,'/api/files',{headers:ownerHeaders});
  assert.equal(listing.status,200,'S49_PROJECT_IMAGE_CATALOG');
  const catalog=JSON.parse(listing.body.toString('utf8'));
  assert.equal(catalog.siteId,alice.siteId);
  assert.deepEqual(catalog.projectIds,[alice.project]);
  const asset=catalog.files.find(file=>file.kind==='image'&&file.name===name);
  assert.ok(uuid(asset?.id)&&asset.state==='ready');
  const digest=createHash('sha256').update(fixturePng).digest('hex');
  assert.equal(asset.sha256,digest);
  async function reference(project,basis){
    const requestId=randomUUID();
    const body=JSON.stringify({requestId,slot:'project:'+project,assetId:asset.id,expectedRevision:basis});
    const response=await localWorkerRequest(origin,'/api/files/reference',{method:'POST',headers:{
      ...ownerHeaders,origin,'content-type':'application/json','content-length':Buffer.byteLength(body),
    },body});
    return {requestId,status:response.status,value:JSON.parse(response.body.toString('utf8'))};
  }
  const bound=await reference(alice.project,catalog.revision);
  assert.equal(bound.status,200,'S49_PROJECT_REFERENCE');
  const revision=catalog.revision+1;
  assert.deepEqual(bound.value,{requestId:bound.requestId,assetId:asset.id,revision,state:'ready'});
  const method=await reference(alice.method,revision);
  const foreign=await reference(bob.project,revision);
  assert.deepEqual([method.status,foreign.status],[404,404]);

  await browser.native.reload();
  await browser.ready(ready,name);
  await browser.exec(fileRow+'.querySelector("button").click()',name);
  await browser.ready('return [...document.images].some(i=>i.alt===arguments[0]&&i.complete&&i.naturalWidth===96)',name);
  await browser.screenshot('real-project-image');
  budget.take('independentSqlObservations');
  const proof=JSON.parse(readOnly(`SELECT json_build_object('version',o.version,'sha256',f.sha256,
    'slot',v.slot,'revision',v.revision,'receipt',r.state,
    'rejectedOperations',(SELECT count(*) FROM site_private.s49_file_operations WHERE request_id IN (${id(method.requestId)},${id(foreign.requestId)})))
    FROM site_private.s49_files f
    JOIN site_private.s49_ready_files ready USING(site_id,asset_id)
    JOIN site_private.s49_file_revisions v USING(site_id,asset_id)
    JOIN site_private.s49_file_receipts r ON (r.site_id,r.request_id)=(v.site_id,v.request_id)
    JOIN storage.objects o ON o.name=f.site_id::text||'/'||f.asset_id::text||'/'||f.object_version::text||'.png'
      AND o.bucket_id='users-site-assets-private' AND o.version=ready.native_version::text
      AND o.archived_at IS NULL AND NOT o.is_delete_marker
    WHERE (f.site_id,f.asset_id,v.request_id)=(${id(alice.siteId)},${id(asset.id)},${id(bound.requestId)});`));
  assert.ok(uuid(proof?.version));
  assert.deepEqual(proof,{version:proof.version,sha256:digest,slot:'project:'+alice.project,revision,receipt:'ready',rejectedOperations:0});
  saveEvidence('projectImage',{asset:asset.id,project:alice.project,reference:bound.requestId,proof,
    wrongMethod:method.status,foreignProject:foreign.status,chromeRefresh:true});
}
