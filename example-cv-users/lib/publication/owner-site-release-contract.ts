import {deny,exact,uuid} from '../business/protocol.mjs';
import type {UsersEnv} from '../config.ts';
import type {FullPublicationStatus} from './j6-release-contract.ts';

export const ownerReleaseRpcOrigin='https://owner-site-release.internal.example-cv.com';
export const ownerReleaseProjectionOrigin='https://site-projection.internal.example-cv.com';
export const ownerReleaseFileOrigin='https://site-media.internal.example-cv.com';
export const ownerReleaseRoutine='owner_site_release';
export const ownerReleaseHost=/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example-cv\.com$/;
const testReleaseHost=/^[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test$/;
export const releaseReplyLimit=4096;
const validRevision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function ownerReleaseProjectionEnabled(env:UsersEnv){
  return env.USERS_MODE==='production'&&env.USERS_PUBLICATION_PUBLIC_MODE==='owner-v1'
    &&typeof env.USERS_OWNER_RELEASE_PUBLIC?.fetch==='function';
}

function validOrigin(value:unknown,production:boolean){
  return typeof value==='string'&&value.startsWith('https://')&&
    (production?ownerReleaseHost:testReleaseHost).test(value.slice('https://'.length));
}

export function readReleaseCommand(value:unknown){
  const cmd=exact(value,['action','sourceVersionId','publicationRevision','requestId']);
  if(!uuid(cmd.requestId)||!validRevision(cmd.publicationRevision)||(
    cmd.action==='publish'?!uuid(cmd.sourceVersionId):cmd.action!=='withdraw'||cmd.sourceVersionId!==null))
    return deny('INVALID_INPUT',400);
  return cmd;
}

export function readReleaseCall(value:unknown){
  const row=exact(value,['target','view_key','command']);
  if(!uuid(row.target))return deny('INVALID_INPUT',400);
  const {target,view_key:view}=row;
  if(view==='status'&&row.command===null)return {target,view,command:null};
  if(view!=='submit'&&view!=='receipt')return deny('INVALID_INPUT',400);
  return {target,view,command:readReleaseCommand(row.command)};
}

export function readReleaseReply(value:unknown,call:ReturnType<typeof readReleaseCall>,production:boolean){
  const {target,view,command}=call;
  if(view==='status'){
    const state=exact(value,['siteId','revision','snapshotId','sourceVersionId','verifiedOrigin']) as FullPublicationStatus;
    if(state.siteId!==target||!validRevision(state.revision)||(state.snapshotId!==null&&!uuid(state.snapshotId))||
      (state.sourceVersionId!==null&&(!uuid(state.sourceVersionId)||state.snapshotId===null))||
      (state.verifiedOrigin!==null&&!validOrigin(state.verifiedOrigin,production)))throw Error('J6_OWNER_STATUS');
    return state;
  }
  if(view==='receipt'&&JSON.stringify(value)==='{"state":"unknown"}')return {state:'unknown'};
  const entry=exact(value,['state','receipt']);
  const receipt=exact(entry.receipt,['site_id','requestId','digest','changed','pointer']);
  const pointer=exact(receipt.pointer,['revision','snapshotId']);
  if(!command||entry.state!=='confirmed'||receipt.site_id!==target||receipt.requestId!==command.requestId||
    typeof receipt.digest!=='string'||!/^[a-f0-9]{64}$/.test(receipt.digest)||typeof receipt.changed!=='boolean'||
    !validRevision(pointer.revision)||pointer.revision!==(command.publicationRevision as number)+Number(receipt.changed)||
    (command.action==='publish'?!uuid(pointer.snapshotId):pointer.snapshotId!==null))throw Error('J6_OWNER_RECEIPT');
  return entry;
}
