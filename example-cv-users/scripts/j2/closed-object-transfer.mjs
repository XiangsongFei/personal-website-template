import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {assetKind,assetLimit,assetMime} from '../../lib/assets/contract.ts';
import {assetObjectKey} from '../../lib/business/asset-protocol.mjs';
import {uuid} from '../../lib/business/protocol.mjs';
import {safeEnv,sha256} from '../j1-a/inputs.mjs';
import {verifyStagedStockStorage} from './stock-storage.mjs';
import {fileBackupLimit} from '../j4/file-backup.mjs';

const bucket='users-site-assets-private';
const mimeAttr='com.apple.metadata.supabase.content-type';
const storageAttrs=new Set(['cache-control','content-encoding','content-type','etag'].map(key=>'com.apple.metadata.supabase.'+key));

function privateRoot(path){
  const info=lstatSync(path);
  return info.isDirectory()&&realpathSync(path)===path&&info.uid===process.getuid()&&(info.mode&0o077)===0;
}

function inventory(tenant,rows){
  assert.ok(Array.isArray(rows)&&rows.length>=1&&rows.length<=6,'J2_C2_OBJECT_COUNT');
  const files=rows.map(row=>{
    const {siteId,assetId,objectVersion,nativeVersion,kind,size,sha256:digest}=row;
    assert.ok([siteId,assetId,objectVersion,nativeVersion].every(uuid)&&assetKind(kind)&&
      Number.isSafeInteger(size)&&size>0&&size<=assetLimit(kind)&&/^[0-9a-f]{64}$/.test(digest),'J2_C2_OBJECT_BOUND');
    const mime=assetMime(kind);
    const key=assetObjectKey({site_id:siteId,asset_id:assetId,object_version:objectVersion,mime_type:mime});
    const relative=join(tenant,tenant,bucket,key,nativeVersion);
    return {key:[siteId,assetId,objectVersion,nativeVersion].join('/'),relative,objectName:key,nativeVersion,mime,size,digest};
  }).sort((left,right)=>left.relative.localeCompare(right.relative));
  assert.equal(new Set(files.map(file=>file.relative)).size,files.length,'J2_C2_OBJECT_DUPLICATE');
  assert.ok(files.reduce((count,file)=>count+file.size,0)<=fileBackupLimit,'J2_C2_OBJECT_CAPACITY');
  return files;
}

function observe(root,entries){
  assert.ok(privateRoot(root),'J2_C2_OBJECT_ROOT');
  const present=readdirSync(root,{withFileTypes:true,recursive:true}).flatMap(entry=>{
    assert.ok(entry.isDirectory()||entry.isFile(),'J2_C2_UNEXPECTED_OBJECT_TYPE');
    return entry.isFile()?[join(entry.parentPath,entry.name).slice(root.length+1)]:[];
  });
  assert.deepEqual(present.sort(),entries.map(row=>row.relative).sort(),'J2_C2_OBJECT_SET');
  const bytes=new Map(),attributes=new Map();
  for(const entry of entries){
    const path=join(root,entry.relative);
    const info=lstatSync(path);
    assert.ok(info.isFile()&&realpathSync(path)===path&&info.uid===process.getuid()&&info.size===entry.size,'J2_C2_OBJECT_FILE');
    const actual=readFileSync(path);
    assert.equal(sha256(actual),entry.digest,'J2_C2_OBJECT_CONTENT');
    const names=execFileSync('/usr/bin/xattr',[path],{encoding:'utf8',env:safeEnv,timeout:2000}).trim().split('\n')
      .filter(name=>name.startsWith('com.apple.metadata.supabase.')).sort();
    assert.ok(names.every(name=>storageAttrs.has(name)),'J2_C2_OBJECT_XATTR');
    const values=Object.fromEntries(names.map(name=>[name,execFileSync('/usr/bin/xattr',['-p','-x',name,path],
      {encoding:'utf8',env:safeEnv,timeout:2000}).replace(/\s/g,'').toLowerCase()]));
    assert.equal(values[mimeAttr],Buffer.from(entry.mime).toString('hex'),'J2_C2_OBJECT_MIME');
    bytes.set(entry.key,actual);
    attributes.set(entry.key,{mtime:info.mtimeMs,values});
  }
  return {bytes,attributes};
}

export function closedObjectTransfer({sourceRoot,restoreRoot,tenant}){
  assert.equal(process.platform,'darwin','J2_C2_NATIVE_FILES');
  const legacy=/^j2-b-[0-9a-f]{16}$/.test(tenant)&&/^\/private\/tmp\/ecv-j2b-[A-Za-z0-9]+$/.test(sourceRoot);
  const joint=/^j6-c-[0-9a-f]{16}$/.test(tenant)&&sourceRoot==='/private/tmp/ecv-'+tenant;
  const legacyRestore=/^\/private\/tmp\/ecv-j2a-[A-Za-z0-9]+$/.test(restoreRoot);
  const jointRestore=restoreRoot==='/private/tmp/ecv-j2-a-'+tenant.slice(-16);
  assert.ok((legacy&&legacyRestore||joint&&jointRestore)&&
    privateRoot(sourceRoot)&&privateRoot(restoreRoot),'J2_C2_OBJECT_SCOPE');
  const source=join(sourceRoot,'objects'),restore=join(restoreRoot,'objects');
  const restoreTenant=joint?'j2-a-'+tenant.slice(-16):tenant;
  let witness;
  return {
    readSource(rows){
      assert.equal(witness,undefined,'J2_C2_OBJECT_READ_TWICE');
      const entries=inventory(tenant,rows);
      witness={entries,...observe(source,entries)};
      return witness.bytes;
    },
    stageRestored(rows,bytes){
      const entries=inventory(tenant,rows);
      assert.deepEqual(entries,witness?.entries,'J2_C2_OBJECT_SET');
      assert.equal(bytes,witness.bytes,'J2_C2_OBJECT_DESTINATION_BYTES');
      if(joint){
        const bootstrap=join(restore,restoreTenant);
        assert.ok(privateRoot(restore),'J2_C2_OBJECT_DESTINATION_ROOT');
        assert.deepEqual(readdirSync(restore),[restoreTenant],'J2_C2_OBJECT_DESTINATION_SCOPE');
        const owner=lstatSync(bootstrap);
        assert.ok(owner.isDirectory()&&realpathSync(bootstrap)===bootstrap&&owner.uid===process.getuid(),
          'J2_C2_OBJECT_BOOTSTRAP_IDENTITY');
        assert.deepEqual(readdirSync(bootstrap),[],'J2_C2_OBJECT_BOOTSTRAP_NOT_EMPTY');
      }else{
        assert.ok(!existsSync(restore),'J2_C2_OBJECT_DESTINATION');
        mkdirSync(restore,{mode:0o700});
      }
      assert.deepEqual(observe(source,entries),{bytes:witness.bytes,attributes:witness.attributes},'J2_C2_OBJECT_SOURCE_DRIFT');
      const destination=inventory(restoreTenant,rows);
      for(const [index,entry] of entries.entries()){
        assert.equal(destination[index].key,entry.key);
        const path=join(restore,destination[index].relative);
        mkdirSync(dirname(path),{mode:0o700,recursive:true});
        execFileSync('/bin/cp',['-p',join(source,entry.relative),path],{env:safeEnv,timeout:5000});
      }
    },
    readRestored(rows){
      const entries=inventory(tenant,rows);
      assert.deepEqual(entries,witness?.entries,'J2_C2_OBJECT_SET');
      const copied=observe(restore,inventory(restoreTenant,rows));
      assert.deepEqual(copied.attributes,witness.attributes,'J2_C2_OBJECT_METADATA_DRIFT');
      return copied.bytes;
    },
    verifyNativeBackend(rows,stock,take,signal){
      assert.ok(joint&&stock&&typeof take==='function','J2_C2_BACKEND_READ_SCOPE');
      const entries=inventory(restoreTenant,rows);
      assert.equal(entries.length,1,'J2_C2_BACKEND_READ_COUNT');
      const [{objectName,nativeVersion,mime,size,digest}]=entries;
      const stage=verifyStagedStockStorage(stock,join(restoreRoot,'stock-storage'));
      signal?.throwIfAborted();
      take({backendReads:2});
      const wrongVersion=nativeVersion==='00000000-0000-4000-8000-000000000000'?
        '00000000-0000-4000-8000-000000000001':'00000000-0000-4000-8000-000000000000';
      const input={objectName,nativeVersion,wrongVersion,mime,size};
      const probe=`
        const input=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
        const assert=require('node:assert/strict');
        const {createHash}=require('node:crypto');
        const {getConfig}=require('./dist/config.js');
        const {FileBackend}=require('./dist/storage/backend/file.js');
        const {TenantLocation}=require('./dist/storage/locator.js');
        (async()=>{
          const config=getConfig(),location=new TenantLocation(config.storageS3Bucket);
          const object=location.getKeyLocation({tenantId:config.tenantId,bucketId:${JSON.stringify(bucket)},objectName:input.objectName});
          const backend=new FileBackend();
          const read=version=>backend.getObject(location.getRootLocation(),object,version,{});
          const result=await read(input.nativeVersion);
          assert.equal(result.httpStatusCode,200);
          assert.equal(result.metadata.mimetype,input.mime);
          assert.equal(result.metadata.contentLength,input.size);
          let length=0;
          const hash=createHash('sha256');
          for await(const chunk of result.body){length+=chunk.length;assert.ok(length<=input.size);hash.update(chunk);}
          assert.equal(length,input.size);
          await assert.rejects(()=>read(input.wrongVersion),{code:'ENOENT'});
          process.stdout.write(JSON.stringify({tenant:config.tenantId,length,sha256:hash.digest('hex'),wrongVersionDenied:true}));
        })().catch(()=>{process.exitCode=1;});`;
      let proof;
      try{
        proof=JSON.parse(execFileSync(stage.node,['-e',probe],{cwd:stage.cwd,input:JSON.stringify(input),encoding:'utf8',
          stdio:['pipe','pipe','pipe'],maxBuffer:2048,timeout:5000,env:{...safeEnv,NODE_ENV:'production',STORAGE_BACKEND:'file',
            STORAGE_FILE_BACKEND_PATH:restore,TENANT_ID:restoreTenant,GLOBAL_S3_BUCKET:restoreTenant,
            TUS_USE_FILE_VERSION_SEPARATOR:'false',AUTH_JWT_SECRET:'offline-backend-no-auth-synthetic-placeholder',
            DATABASE_URL:'postgresql://unused@localhost/unused?host=%2Fabsent-j2-backend-socket'}}));
      }catch{throw Error('J2_C2_BACKEND_READ');}
      assert.deepEqual(proof,{tenant:restoreTenant,length:size,sha256:digest,wrongVersionDenied:true},'J2_C2_BACKEND_WITNESS');
      return {version:nativeVersion,...proof};
    },
  };
}
