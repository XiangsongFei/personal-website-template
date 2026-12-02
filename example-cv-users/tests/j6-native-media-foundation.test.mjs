import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkedFile,nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {j5SceneBuild} from '../scripts/j5/scene-build.mjs';
import {checkJ6BEvidence,openJ6BJournal,readJ6BEvidence} from '../scripts/j6/media-scene-evidence.mjs';
import {j6NativeTarget} from '../scripts/j6/native-target.mjs';
import {runJ6BScene} from '../scripts/j6/native-media-scene.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-B serves the exact sealed avatar only from the current native public revision',{
  skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:180_000,
},async t=>{
  const run='j6-b-'+randomBytes(8).toString('hex');
  const pinned=j6NativeTarget(run);
  const textOnly=j6NativeTarget(run.replace('j6-b-','j6-a-'));
  for(const field of ['root','socket','restSocket','authPort','postgresSocketPort'])assert.notEqual(pinned[field],textOnly[field]);
  const {binding}=JSON.parse(checkedFile(priorConfig));
  const tools=nativeBinaries(Object.fromEntries(Object.entries(binding.tools).map(([id,row])=>[id,row.path])));
  for(const [id,expected] of Object.entries(binding.tools))assert.equal(tools[id].sha256,expected.sha256);
  const stock=stockStorageInputs(binding.storage.source);
  assert.equal(stock.binding.archiveSha,binding.storage.archiveSha);
  mkdirSync('.runtime/j6-b',{recursive:true,mode:0o700});
  const directory=mkdtempSync(join(realpathSync('.runtime/j6-b'),'scene-development.'));
  const journal=openJ6BJournal(directory,run);
  const build=j5SceneBuild('dist'), mode='DEVELOPMENT';
  try{
    journal.record('build',{build,mode});
    await runJ6BScene({run,tools,stock,candidateBase,record:journal.record});
  }finally{journal.close();}
  const evidence=checkJ6BEvidence(readJ6BEvidence(journal.path,run),build,mode);
  t.diagnostic(JSON.stringify({run,cleaned:true,evidence:journal.path,...evidence}));
});
