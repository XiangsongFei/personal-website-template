import {digest} from '../../j2/directory.mjs';
import {requireScope,validId} from './window.mjs';

// Outside the restored database. The independent journal must return the
// latest authenticated checkpoint and report gaps as unavailable.
export async function currentPublication(scope,site,pointer,readCheckpoint,signal){
  scope.live();
  signal.throwIfAborted();
  const generation=scope.generation(site.siteId);
  const row=await readCheckpoint({windowId:scope.windowId,siteId:site.siteId},signal);
  signal.throwIfAborted();
  scope.live();
  requireScope(generation.enabled&&row?.bindingId===generation.bindingId&&row.verifiedAt===generation.verifiedAt&&
    row.workerVersion===scope.workerVersion&&row.complete===true&&row.windowId===scope.windowId&&row.target===scope.target&&
    row.siteId===site.siteId&&row.domainId===site.domainId&&row.ownerId===site.ownerId&&
    row.hostname===site.hostname&&Number.isSafeInteger(row.observedRevision)&&row.observedRevision>=0&&
    Number.isSafeInteger(row.publicationRevision)&&row.publicationRevision>=row.observedRevision);
  if(row.enabled===false||row.state==='unpublished')throw Object.assign(Error('NOT_VISIBLE'),{code:'PT404'});
  requireScope(row.enabled===true&&row.state==='published'&&validId(row.snapshotId)&&
    pointer.siteId===site.siteId&&pointer.snapshotId===row.snapshotId&&
    pointer.publicationRevision===row.publicationRevision&&row.publicationRevision>0);
  return row;
}

// Wrap the existing Stage 35 reader. Both receivers must use this wrapper.
// It never accepts a free-form hostname from a database result as authority.
export function scopedQuery(scope,queryReadOnly,readCheckpoint){
  return async(sql,params,signal)=>{
    scope.live();
    const site=scope.sites.find(x=>x.hostname===params[0]);
    if(!site||params.length!==1)throw Object.assign(Error('NOT_VISIBLE'),{code:'PT404'});
    const rows=await queryReadOnly(sql,params,signal);
    requireScope(Array.isArray(rows)&&rows.length===1&&rows[0]?.release?.origin==='https://'+site.hostname);
    const release=rows[0].release;
    const row=await currentPublication(scope,site,release,readCheckpoint,signal);
    requireScope(row.materialDigest===digest([release.snapshot,release.references]));
    return rows;
  };
}
