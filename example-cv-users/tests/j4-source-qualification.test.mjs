import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {appendFileSync,lstatSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {test} from 'node:test';
import {nativeBinaries} from '../scripts/j1-a/inputs.mjs';
import {recoveryTools} from '../scripts/j2/native-recovery.mjs';
import {stockStorageInputs} from '../scripts/j2/stock-storage.mjs';
import {browserInputs} from '../scripts/j3-j4/browser-inputs.mjs';
import {j4SourceQualificationSql,observeJ4SourceOriginalKeys} from '../scripts/j4/source-qualification.mjs';
import {newJ4RunInputs} from '../scripts/j4/run-inputs.mjs';
import {runJ4NativeSequence} from '../scripts/j4/native-sequence.mjs';

const restoreRun=process.env.J4_TEST_SOURCE_RESTORE==='1';
const privateText=process.env.J4_TEST_SOURCE_PREVIEW==='1';
const sourceFileRun=restoreRun||privateText||process.env.J4_TEST_SOURCE_FILES==='1';
const requested=sourceFileRun||process.env.J4_TEST_SOURCE_QUALIFICATION==='1';
const configPath=process.env.J3_TEST_PG_TOOLS;
const artifact=process.env.J3_REHEARSAL_DIST;
const journal=process.env.J4_TEST_SOURCE_QUALIFICATION_JOURNAL;
const browserEvidence=process.env.J4_TEST_RESTORE_BROWSER_EVIDENCE;

function browserConfig(){
  if(!browserEvidence)return;
  assert.ok((restoreRun||privateText)&&process.env.J4_TEST_RESTORE_PLAYWRIGHT,'J4_SAME_SOURCE_BROWSER_BINDING');
  const dir=lstatSync(browserEvidence);
  assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077)&&realpathSync(browserEvidence)===browserEvidence,
    'J4_SAME_SOURCE_PRIVATE_BROWSER_EVIDENCE');
  assert.deepEqual(readdirSync(browserEvidence),[],'J4_SAME_SOURCE_BROWSER_DESTINATION');
  return {evidence:browserEvidence,tools:browserInputs(process.env.J4_TEST_RESTORE_PLAYWRIGHT)};
}

test('J4 source bootstrap exposes only creation and issuance on the pinned closed database',()=>{
  const run='j4-'+'a'.repeat(16),identity='1'.repeat(64);
  const sql=j4SourceQualificationSql({run,identity});
  assert.match(sql.openAuth,/NOT \(\s*EXISTS\(SELECT FROM site_private[.]business_runtime/);
  assert.match(sql.openBootstrap,/GRANT EXECUTE ON FUNCTION site_api[.]create_site\(jsonb\),site_api[.]apply_business_grant\(jsonb\)/);
  assert.doesNotMatch(sql.openBootstrap,/s49_prepare_upload|ALL FUNCTIONS|REENABLE|enabled\s*=\s*true/);
  assert.match(sql.closeIdentity,/J4_SOURCE_IDENTITY_NOT_DRAINED/);
  const owners=['alice','bob'].map(slot=>({slot,uid:randomUUID(),sid:randomUUID(),siteRequest:randomUUID(),proofId:randomUUID()}));
  const read=observeJ4SourceOriginalKeys({run,identity},{runId:randomUUID(),generation:'s49-'+'b'.repeat(20),owners});
  assert.match(read,/^BEGIN READ ONLY;/);
  assert.match(read,/pg_xact_status\(s[.]site_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]register_xid\)/);
  assert.match(read,/pg_xact_status\(s[.]issue_xid\)/);
  for(const owner of owners)for(const key of ['uid','sid','siteRequest','proofId'])assert.ok(read.includes(owner[key]));
  assert.doesNotMatch(read,/\b(?:UPDATE|DELETE|INSERT|GRANT|ALTER)\b/);
});

test(restoreRun?'J4 restores the catalog, bytes and history from the same native upload run':
  sourceFileRun?'J4 native source seals six file versions and preserves their independent receipts':
  'J4 native source creates two scoped sites and grants through live Worker, GoTrue and PostgREST',
  {skip:!requested||process.platform!=='darwin',timeout:restoreRun?280000:150000},async testCase=>{
    assert.ok(configPath&&artifact,'J4_SOURCE_QUALIFICATION_TEST_INPUTS');
    const browser=browserConfig();
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const native=nativeBinaries(config.tools);
    const tools=sourceFileRun?{...native,...recoveryTools(native.psql)}:native;
    const stock=stockStorageInputs(config.storageSource);
    const run='j4-'+randomBytes(8).toString('hex');
    const runInputs=newJ4RunInputs(run);
    const {sourceRunId:runId,siteKeys}=runInputs;
    const evidence={};
    if(journal)writeFileSync(journal,'',{flag:'wx',mode:0o600});
    try{
      await runJ4NativeSequence({run,runId,siteKeys,config,tools,stock,artifact,browser,
        sourceFileRun,restoreRun,privateText,runInputs,record(change){
          if(journal)appendFileSync(journal,JSON.stringify(change)+'\n',{flag:'a',flush:true});
          Object.assign(evidence,change);
        }});
      if(journal){
        const rows=readFileSync(journal,'utf8').trim().split('\n').map(line=>JSON.parse(line));
        assert.equal(rows.find(row=>row.originals).originals.runId,runId);
        assert.equal(rows.filter(row=>row.originals).length,1);
        const witness=rows.find(row=>row.originals).originals;
        for(const owner of witness.owners){
          assert.equal(owner.uid,runInputs.accounts[owner.slot].uid);
          assert.equal(owner.siteRequest,runInputs.siteKeys[owner.slot]);
          assert.equal(owner.proofId,runInputs.sourceProofIds[owner.slot]);
        }
        assert.equal(witness.worker.uid,runInputs.accounts.worker.uid);
      }
    }finally{
      testCase.diagnostic(JSON.stringify(evidence));
    }
  });
