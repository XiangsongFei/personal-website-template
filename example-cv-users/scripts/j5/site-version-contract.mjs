import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {deny,uuid} from '../../lib/business/protocol.mjs';
import {assetLimit,slotKind} from '../../lib/assets/contract.ts';
import {parseSavedPreview} from '../../lib/editor/saved-preview.ts';
import {captureJ5Appearance,captureJ5ProjectMethodPairs} from './draft-contract.mjs';

function revision(value){
  assert.ok(Number.isSafeInteger(value)&&value>=0,'J5_REVISION');
  return value;
}

function fileVersion(ref,siteId,projectIds){
  const {slot,assetId,nativeVersion,sha256,size}=ref;
  assert.equal(ref.siteId,siteId,'J5_FILE_SITE');
  const kind=slotKind(slot);
  assert.ok(kind&&(!slot.startsWith('project:')||projectIds.has(slot.slice(8))),'J5_FILE_SLOT');
  assert.ok(uuid(assetId)&&uuid(nativeVersion)&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256),
    'J5_FILE_VERSION');
  assert.ok(Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind),'J5_FILE_SIZE');
  return {siteId,slot,assetId,nativeVersion,sha256,size};
}

export function normalizeJ5VersionName(name){
  if(typeof name!=='string'||/[\u0000-\u001f\u007f]/.test(name))deny('J5_VERSION_NAME',400);
  const trimmed=name.trim();
  if(!trimmed||trimmed.length>120)deny('J5_VERSION_NAME',400);
  return trimmed;
}

// Materialize one version from data already read at a single consistent point.
// The caller must arrange that read in the datastore transaction.
export function captureJ5SiteVersion({id,name,saved,appearance,methodPairs,files}){
  assert.ok(uuid(id),'J5_VERSION_ID');
  const versionName=normalizeJ5VersionName(name);
  const text=parseSavedPreview(saved);
  assert.ok(text,'J5_TEXT_SNAPSHOT');
  const {siteId}=text;
  assert.equal(files.siteId,siteId,'J5_FILE_SITE');
  if(methodPairs!=null){
    assert.equal(methodPairs.siteId,siteId,'J5_PAIR_SITE');
    assert.ok(Array.isArray(methodPairs.entries),'J5_PAIR_ENTRIES');
  }
  if(appearance)assert.equal(appearance.siteId,siteId,'J5_APPEARANCE_SITE');
  const projects=text.sections.find(row=>row.section==='projects').content.entries;
  const projectIds=new Set(projects.map(row=>row.id));
  const references=files.references.map(ref=>fileVersion(ref,siteId,projectIds)).sort((a,b)=>a.slot.localeCompare(b.slot));
  assert.equal(new Set(references.map(row=>row.slot)).size,references.length,'J5_DUPLICATE_FILE_SLOT');
  return {
    id,name:versionName,siteId,text,appearance:captureJ5Appearance(appearance??undefined),
    methodPairs:methodPairs==null?{revision:0,entries:[]}:
      {revision:revision(methodPairs.revision),entries:captureJ5ProjectMethodPairs(projects,methodPairs.entries)},
    files:{revision:revision(files.revision),references},
  };
}

export function j5DraftBasis(version){
  const {siteId,text,appearance,methodPairs,files}=version;
  return {
    siteId,introduction:text.introduction.revision,
    sections:Object.fromEntries(text.sections.map(row=>[row.section,row.revision])),
    appearance:appearance.revision,methodPairs:methodPairs.revision,files:files.revision,
  };
}

export async function areJ5VersionsReadable(references,isVersionReadable){
  for(const ref of references){
    if(await isVersionReadable(ref)!==true)return false;
  }
  return true;
}

export async function planJ5PrivateRestore({siteId,requestId,target,current,expected,isVersionReadable}){
  assert.ok(uuid(requestId)&&uuid(siteId),'J5_RESTORE_ID');
  assert.ok([target.siteId,current.siteId,expected.siteId].every(id=>id===siteId),'J5_RESTORE_SITE');
  if(!isDeepStrictEqual(j5DraftBasis(current),expected))deny('J5_RESTORE_STALE_DRAFT',409);
  if(!await areJ5VersionsReadable(target.files.references,isVersionReadable))deny('J5_RESTORE_UNAVAILABLE_VERSION',409);
  return {
    siteId,requestId,sourceVersionId:target.id,destination:'private-draft',expected:structuredClone(expected),
    content:structuredClone({text:target.text,appearance:target.appearance.appearance,
      methodPairs:target.methodPairs.entries,files:target.files.references}),
    auditAction:'restore-private-draft',
  };
}
