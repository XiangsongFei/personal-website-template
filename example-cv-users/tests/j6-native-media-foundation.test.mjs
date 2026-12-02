import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkedFile,nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {createJ6AFoundation,installJ6ReleaseQualification} from '../scripts/j6/native-foundation.mjs';
import {j6NativeTarget} from '../scripts/j6/native-target.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;

test('J6-B installs the native media lease catalog without opening any business or reading bytes',{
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
  const config={text:join(candidateBase,'J1/01-text-publication.sql'),outbox:join(candidateBase,'J2/02-text-outbox.sql')};
  const counts={sql:0,storage:0};
  const charge=cost=>{for(const key of Object.keys(counts))counts[key]+=cost[key]??0;};
  const source=createJ6AFoundation({run,config,tools,stock,charge,record:()=>{}});
  let verified=false;
  try{
    const installed=await source.install();
    assert.equal(installed.pins.at(-1)?.name,'02-closed-public-media-lease.sql');
    installJ6ReleaseQualification({run,foundation:installed,charge,record:()=>{}});
    charge({sql:1});
    const result=JSON.parse(installed.target.queryDatabase(pinned.database,`BEGIN READ ONLY;
      SELECT json_build_object(
        'mediaClosed',(SELECT NOT enabled AND reader_uid IS NULL AND reader_sid IS NULL FROM site_private.j6_media_runtime),
        'roleScoped',(SELECT NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
          FROM pg_roles WHERE rolname='ecv_j6_media_reader'),
        'storagePolicy',EXISTS(SELECT FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
          AND policyname='j6_public_image_read' AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]),
        'fresh',NOT EXISTS(SELECT FROM storage.objects) AND NOT EXISTS(SELECT FROM site_private.j6_media_read_leases)
          AND NOT EXISTS(SELECT FROM site_private.publication_outbox));
      ROLLBACK;`));
    assert.deepEqual(result,{mediaClosed:true,roleScoped:true,storagePolicy:true,fresh:true});
    verified=true;
  }finally{
    const cleanup=await source.close(verified);
    assert.equal(cleanup.verified,true,'J6_B_NATIVE_FOUNDATION_RETIREMENT');
    if(verified)assert.ok(!existsSync(pinned.root),'J6_B_NATIVE_FOUNDATION_SURVIVED');
  }
  t.diagnostic(JSON.stringify({run,counts,cleaned:true}));
});
