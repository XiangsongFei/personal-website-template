import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { checkedFile, safeEnv, sha256, stageWorkerArtifact } from '../j1-a/inputs.mjs';

const entry = 'dist/start/server.js';
const stockNode = 'toolchain/node-v26.13.1-darwin-arm64/bin/node';
const linuxNode = 'toolchain/node-v26.13.0-linux-x64/bin/node';
const j4LinuxArchiveSha = '097630db0e249682f1605881f72a71a985f4c45f60a5de5f45d7c2608c7e0790';
const sourceSha = '91528077a3a4fe68462b3f8b6de0fe14617f70a59c4326d63b7273ba5d31b93d';
const pinned = {
  [entry]: '50f00041d851716d3af038a919def2b46561a0ee8e4c9e0e3d40d9530f2ff671',
  [stockNode]: '266dec4dce3a6cdcf5cdc38722a00cf5ae6a12cc51068d2a227655bbb75751ec',
  'package-lock.json': '3c68da529a065aa2b4236c67a24b295cd9fb5a7a03d2c01c9ea7aa8e636a8cac',
};
function tree(root, relative) {
  const path = join(root, relative);
  const info = lstatSync(path);
  if (info.isDirectory()) return readdirSync(path).sort().filter(name => name !== '.bin')
    .flatMap(name => tree(root, join(relative, name)));
  assert.ok(info.isFile(), 'J2_STORAGE_FILE_TYPE');
  return [[relative, sha256(checkedFile(path)), !!(info.mode & 0o100)]];
}

export function stockStorageInputs(source) {
  assert.ok(source && realpathSync(source) === source && source.endsWith('/storage-source-v1.98.0'), 'J2_STORAGE_SOURCE');
  checkedFile(join(source, 'source.tar.gz'), sourceSha);
  for (const [name, digest] of Object.entries(pinned)) checkedFile(join(source, name), digest);
  assert.equal(execFileSync(join(source, stockNode), ['--version'], { env: safeEnv, encoding: 'utf8', timeout: 5000 }).trim(), 'v26.13.1');
  const records = ['dist', 'migrations', 'static', 'node_modules', 'package.json', 'package-lock.json', stockNode]
    .flatMap(path => tree(source, path));
  const files = Object.fromEntries(records.map(([path, digest]) => [path, digest]));
  const executables = records.filter(([, , executable]) => executable).map(([path]) => path);
  for (const [name, digest] of Object.entries(pinned)) assert.equal(files[name], digest);
  assert.ok(executables.includes(stockNode));
  const migrations = Object.fromEntries(Object.entries(files).filter(([path]) => /^migrations\/tenant\/[^/]+\.sql$/.test(path)));
  assert.ok(Object.keys(migrations).length > 0);
  return { source, files, executables, binding: {
    source, version: '1.98.0', node: '26.13.1', sourceSha, entry, pinned, migrations,
    files: records.length, archiveSha: sha256(JSON.stringify(records)),
  } };
}

export function stageStockStorage(inputs, destination) {
  const node=storageNode(inputs);
  stageWorkerArtifact(inputs.source, destination, inputs.files, inputs.executables);
  return { node: join(destination, node), entry: join(destination, entry), cwd: destination };
}

function storageNode(inputs){
  if(inputs.node===undefined)return stockNode;
  assert.ok(process.platform==='linux'&&process.arch==='x64'&&inputs.node===linuxNode,'J4_LINUX_STORAGE_ENTRY');
  return linuxNode;
}

export function j4LinuxStockStorageInputs(source) {
  assert.ok(process.platform==='linux'&&process.arch==='x64'&&realpathSync(source)===source,'J4_LINUX_STORAGE_SOURCE');
  const info=lstatSync(source);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&!(info.mode&0o077),'J4_LINUX_STORAGE_PRIVATE');
  const records=['dist','migrations','node_modules','package.json','package-lock.json','toolchain'].flatMap(path=>tree(source,path));
  const archiveSha=sha256(JSON.stringify(records));
  assert.equal(archiveSha,j4LinuxArchiveSha,'J4_LINUX_STORAGE_ARCHIVE');
  const files=Object.fromEntries(records.map(([path,digest])=>[path,digest]));
  const executables=records.filter(([, , executable])=>executable).map(([path])=>path);
  assert.equal(files[entry],pinned[entry],'J4_LINUX_STORAGE_ENTRY');
  assert.equal(files['package-lock.json'],pinned['package-lock.json'],'J4_LINUX_STORAGE_LOCK');
  assert.ok(executables.includes(linuxNode),'J4_LINUX_STORAGE_NODE');
  assert.equal(execFileSync(join(source,linuxNode),['--version'],{env:safeEnv,encoding:'utf8',timeout:5000}).trim(),'v26.13.0');
  return {source,files,executables,node:linuxNode};
}

// Verify the installer-owned copy again before a second, read-only launch.
export function verifyStagedStockStorage(inputs,destination){
  const info=lstatSync(destination);
  assert.ok(info.isDirectory()&&info.uid===process.getuid()&&!(info.mode&0o077)&&realpathSync(destination)===destination,
    'J2_STORAGE_STAGE_DIRECTORY');
  const names=readdirSync(destination).sort();
  const log=join(destination,'storage.log');
  const runtimeLog=lstatSync(log);
  assert.ok(runtimeLog.isFile()&&runtimeLog.uid===process.getuid()&&!(runtimeLog.mode&0o077),'J2_STORAGE_STAGE_LOG');
  const records=names.filter(name=>name!=='storage.log').flatMap(path=>tree(destination,path));
  assert.deepEqual(Object.fromEntries(records.map(([path,digest])=>[path,digest])),inputs.files,'J2_STORAGE_STAGE_DRIFT');
  assert.deepEqual(records.filter(([, ,executable])=>executable).map(([path])=>path).sort(),
    [...inputs.executables].sort(),'J2_STORAGE_STAGE_EXECUTABLES');
  return {node:join(destination,storageNode(inputs)),entry:join(destination,entry),cwd:destination};
}
