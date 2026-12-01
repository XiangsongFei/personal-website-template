// Storage 1.98.0 file backend, with TenantLocation and the regular '/' version separator.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {safeEnv,sha256} from '../j1-a/inputs.mjs';
import {assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {assetKind,assetLimit,assetMime} from '../../lib/assets/contract.ts';
import {uuid} from '../../lib/business/protocol.mjs';

export const fileBackupLimit = 32 * 1024 * 1024;
const bucket = 'users-site-assets-private';
const scope = /^j4-[a-f0-9]{16}$/;
const attrs = ['cache-control','content-encoding','content-type','etag'].map(key=>'com.apple.metadata.supabase.'+key);
const readAttr = (file,key) => execFileSync('/usr/bin/xattr',['-p','-x',key,file],
  {encoding:'utf8',env:safeEnv,timeout:2000}).replace(/\s/g,'').toLowerCase();
const isPrivateDirectory = dir => {
  const info=lstatSync(dir);
  return info.isDirectory() && info.uid===process.getuid() && !(info.mode&0o077) && realpathSync(dir)===dir;
};
export function byteInventory(run, committed) {
  assert.match(run,scope,'J4_FILE_SCOPE');
  assert.ok(Array.isArray(committed) && committed.length>=1 && committed.length<=6,'J4_FILE_COUNT');
  const entries=committed.map(row=>{
    const {siteId,assetId,objectVersion,nativeVersion,size,sha256:checksum,kind}=row;
    assert.ok(assetKind(kind)&&[siteId,assetId,objectVersion,nativeVersion].every(uuid)
      && Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind)&&/^[a-f0-9]{64}$/.test(checksum),'J4_FILE_INVENTORY');
    const mime=assetMime(kind);
    const objectKey=assetObjectKey({site_id:siteId,asset_id:assetId,object_version:objectVersion,mime_type:mime});
    return {siteId,assetId,objectVersion,nativeVersion,kind,size,sha256:checksum,mime,relative:[run,run,bucket,objectKey,nativeVersion].join('/')};
  }).sort((a,b)=>a.relative<b.relative?-1:a.relative>b.relative?1:0);
  assert.equal(new Set(entries.map(row=>row.relative)).size,entries.length,'J4_FILE_DUPLICATE');
  assert.ok(entries.reduce((n,row)=>n+row.size,0)<=fileBackupLimit,'J4_FILE_BYTE_BUDGET');
  return entries;
}

function listExact(root) {
  return readdirSync(root,{recursive:true,withFileTypes:true}).flatMap(item=>{
    assert.ok(item.isFile()||item.isDirectory(),'J4_FILE_LINK_OR_SPECIAL');
    return item.isFile()?[join(item.parentPath,item.name).slice(root.length+1)]:[];
  }).sort();
}
function observe(root,entries){
  assert.ok(isPrivateDirectory(root),'J4_FILE_ROOT_MODE');
  assert.deepEqual(listExact(root),entries.map(row=>row.relative),'J4_FILE_BACKEND_SCOPE');
  return entries.map(row=>{
    const path=join(root,row.relative), info=lstatSync(path);
    assert.ok(info.isFile()&&info.uid===process.getuid()&&info.size===row.size&&realpathSync(path)===path,'J4_FILE_MODE_OR_SIZE');
    const hash=sha256(readFileSync(path));
    assert.equal(hash,row.sha256,'J4_FILE_CONTENT_DIGEST');
    const names=execFileSync('/usr/bin/xattr',[path],{encoding:'utf8',env:safeEnv,timeout:2000}).trim().split('\n').filter(name=>name.startsWith('com.apple.metadata.supabase.')).sort();
    assert.ok(names.every(name=>attrs.includes(name)),'J4_FILE_UNEXPECTED_XATTR');
    const values=Object.fromEntries(names.map(name=>[name,readAttr(path,name)]));
    assert.equal(values['com.apple.metadata.supabase.content-type'],Buffer.from(row.mime).toString('hex'),'J4_FILE_CONTENT_TYPE');
    return {...row,mtimeMs:info.mtimeMs,attributes:values};
  });
}

export function copyStoppedFileBackend(run,{source,destination,committed,expected}) {
  assert.equal(process.platform,'darwin','J4_FILE_NATIVE_PLATFORM');
  assert.match(run,scope,'J4_FILE_SCOPE');
  const root='/private/tmp/ecv-'+run;
  const copy=source===root+'/objects'&&destination===root+'-backup/objects'&&expected===undefined;
  const restore=source===root+'-backup/objects'&&destination===root+'-restore/objects'&&Array.isArray(expected);
  assert.ok(copy||restore,'J4_FILE_COPY_SCOPE');
  assert.ok(isPrivateDirectory(dirname(destination)),'J4_FILE_ROOT_MODE');
  const entries=byteInventory(run,committed);
  const observed=observe(source,entries);
  if(expected!==undefined)assert.deepEqual(observed,expected,'J4_FILE_BACKUP_CHANGED');
  mkdirSync(destination,{mode:0o700});
  for(const {relative} of entries){
    const target=join(destination,relative);
    mkdirSync(dirname(target),{mode:0o700,recursive:true});
    // macOS cp -p preserves the time and backend metadata xattrs.
    execFileSync('/bin/cp',['-p',join(source,relative),target],{env:safeEnv,timeout:5000});
  }
  assert.deepEqual(observe(destination,entries),observed,'J4_FILE_BACKUP_STAGING');
  return {manifest:observed,sha256:sha256(JSON.stringify(observed))};
}

// Recheck the restored directory just before opening its read policy. This
// uses a closed local file backend and the independently matched inventory.
export function observeRestoredFileBackend(run,committed){
  const entries=byteInventory(run,committed);
  const manifest=observe('/private/tmp/ecv-'+run+'-restore/objects',entries);
  return {manifest,sha256:sha256(JSON.stringify(manifest))};
}
