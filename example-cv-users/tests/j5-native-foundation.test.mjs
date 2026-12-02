import {test} from 'node:test';
import {runJ5NativeScene} from '../scripts/j5/native-scene.mjs';

const priorConfig=process.env.J5_TEST_PG_TOOLS;
const candidateBase=process.env.J5_TEST_FROZEN_SQL_ROOT;
const cases={
  j2:'J5 and J6 candidates install over the native closed foundation with ordinary ACLs closed',
  j5:'J5 dedicated native target qualifies real GoTrue sessions and confines private workspace changes',
};
for(const [profile,title] of Object.entries(cases)){
  test(title,{skip:process.platform!=='darwin'||!priorConfig||!candidateBase,timeout:300_000},t=>
    runJ5NativeScene({profile,priorConfig,candidateBase,nativeBrowsers:process.env.J5_TEST_NATIVE_BROWSERS==='1',
      repeatClosedPreflight:process.env.J5_TEST_REUSE_CLOSED_EVIDENCE!=='1',diagnostic:value=>t.diagnostic(JSON.stringify(value))}));
}
