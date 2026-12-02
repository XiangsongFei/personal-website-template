import assert from 'node:assert/strict';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {literal} from '../../scripts/j1-a/sql.mjs';
import {unixRpc} from '../../scripts/j1-a/target.mjs';
import {bilingualSections} from '../../scripts/j5/native-scene.mjs';
import {j5PrivateWindowSql} from '../../scripts/j5/private-window.mjs';
import {j6aSceneId} from '../../scripts/j6/native-target.mjs';

export async function captureNativeMediaRelease({run,identity,qualified,source,fixture,photo,slot='avatar',sql,take,record,populateRecovery=false}){
  assert.ok(['avatar','pdf-zh','pdf-en'].includes(slot),'J6_NATIVE_RELEASE_FILE_SLOT');
  const owner={...qualified.owners[0],token:qualified.ownerTokens[0]};
  const id=label=>j6aSceneId(run,label);
  const draft=j5PrivateWindowSql({run,identity},qualified,{afterFiles:true,releasePreparation:true,durationSeconds:100});
  const writer=fixture.connect(owner,qualified.socketPath);
  async function call(action,command=null,resource='j5_owner_site_version'){
    take({rpc:1,...(action==='receipt'?{keyReads:1}:['create','save'].includes(action)?{nativeWrites:1}:{})});
    const reply=await unixRpc(qualified.socketPath,'j5_private_workspace',{
      rpc_key:resource,target:owner.siteId,action,command},owner.token,'site_api',undefined,2_001_024);
    assert.equal(reply.status,200,'J6_B_NATIVE_MEDIA_VERSION_'+action+'_'+reply.body?.code);
    return reply.body;
  }
  let history=false;
  try{
    await source.armHistory();
    history=true;
    sql(draft.open);
    writer.open();
    const before=await call('current');
    await writer.introduction(before,{zh:'公开图片版本的合成履历',en:'Synthetic resume with a public image version'});
    if(slot==='avatar'||populateRecovery){
      const projectId=id('project'),zhMethodId=id('method/zh'),enMethodId=id('method/en');
      const sections=bilingualSections(run,projectId,zhMethodId,enMethodId,name=>id('record/'+name));
      for(const [section,content] of Object.entries(sections))await writer.section(section,before.basis.sections[section],content);
      if(populateRecovery){
        for(const [resource,table,fields] of [
          ['j5_owner_method_pairs','j5_method_pair_revisions',{projectRevision:1,pairs:[{id:id('recovery/pair'),projectId,zhMethodId,enMethodId}]}],
          ['j5_owner_appearance','j5_appearance_revisions',{appearance:{...defaultPreviewAppearance,palette:'indigo'}}],
        ]){
          const command={requestId:id('recovery/'+table.replaceAll('_','-')),expectedRevision:0,...fields};
          record('version',{state:'dispatching',requestId:command.requestId});
          const saved=await call('save',command,resource);
          assert.equal(saved.snapshot?.revision,1,'J2_C2_METADATA_REVISION');
          take({keyReads:1});
          assert.equal(sql(`BEGIN READ ONLY; SELECT EXISTS(SELECT FROM site_private.${table} WHERE
            (site_id,request_id,actor_uid,actor_sid,revision)=(${[owner.siteId,command.requestId,owner.uid,owner.sid].map(literal).join(',')},1));
            ROLLBACK;`),'t','J2_C2_METADATA_ORIGINAL');
          record('version',{state:'persisted',requestId:command.requestId});
        }
      }
    }
    const saved=await call('current');
    const command={requestId:id('media-version'),name:'Native media version',expected:saved.basis};
    record('version',{state:'dispatching',requestId:command.requestId});
    const version=await call('create',command);
    assert.equal(version.state,'confirmed');
    assert.deepEqual(await call('receipt',command),version);
    take({keyReads:1});
    assert.equal(sql(`BEGIN READ ONLY;
      SELECT EXISTS(SELECT FROM site_private.j5_site_versions
        WHERE (site_id,request_id,version_id,actor_uid,actor_sid)=
          (${[owner.siteId,command.requestId,version.versionId,owner.uid,owner.sid].map(literal).join(',')})
          AND EXISTS(SELECT FROM jsonb_array_elements(material->'files') file WHERE file->>'slot'=${literal(slot)}
            AND (file->>'assetId',file->>'nativeVersion',file->>'sha256')=
              (${[photo.assetId,photo.nativeVersion,photo.sha256].map(literal).join(',')})));
      ROLLBACK;`),'t','J6_B_VERSION_FILE_PROVENANCE');
    record('version',{state:'persisted',requestId:command.requestId,versionId:version.versionId,nativeVersion:photo.nativeVersion});
    return version.versionId;
  }finally{
    try{writer.close();}
    finally{
      try{if(history){sql(draft.close);assert.equal(sql(draft.observeClosed),'t');}}
      finally{if(history)await source.retireJ6DraftHistory();}
    }
  }
}
