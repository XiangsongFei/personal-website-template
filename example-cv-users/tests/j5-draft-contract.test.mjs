import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {defaultPreviewAppearance} from '../lib/editor/preview-appearance.ts';
import {captureJ5Appearance,captureJ5ProjectMethodPairs} from '../scripts/j5/draft-contract.mjs';

test('J5 legacy theme resolves to the current defaults and saved appearance uses the existing whitelist',()=>{
  assert.deepEqual(captureJ5Appearance(),{revision:0,appearance:defaultPreviewAppearance});
  const custom={...structuredClone(defaultPreviewAppearance),palette:'custom',font:'custom',
    hidden:['awards','introduction'],customColors:{background:'#ABC',accent:'#51198a'},
    customFonts:{zh:'kai',en:'georgia',heading:'serif'}};
  const snapshot=captureJ5Appearance({revision:6,appearance:custom});
  assert.deepEqual(snapshot,{revision:6,appearance:{
    ...custom,hidden:['introduction','awards'],customColors:{background:'#aabbcc',accent:'#51198a'},
  }});
  assert.throws(()=>captureJ5Appearance({revision:6,appearance:{
    ...custom,customFonts:{...custom.customFonts,en:'external-font'},
  }}),/J5_APPEARANCE_EN_FONT/);
  assert.deepEqual(custom.hidden,['awards','introduction']);
});

test('J5 snapshots preserve explicit method pairing across independent order and reject dangling or cross-project pairs',()=>{
  const zh=[{id:randomUUID()},{id:randomUUID()}],en=[{id:randomUUID()},{id:randomUUID()}];
  const projectId=randomUUID(),foreignId=randomUUID(),foreignMethod={id:randomUUID()};
  const projects=[{id:projectId,methods:{zh:[...zh],en:[...en]}},{id:foreignId,methods:{zh:[],en:[foreignMethod]}}];
  const pair={id:randomUUID(),projectId,zhMethodId:zh[0].id,enMethodId:en[1].id};
  assert.deepEqual(captureJ5ProjectMethodPairs(projects,[]),[]);
  assert.deepEqual(captureJ5ProjectMethodPairs(projects,[pair]),[pair]);
  projects[0].methods.en.reverse();
  assert.deepEqual(captureJ5ProjectMethodPairs(projects,[pair]),[pair]);
  assert.throws(()=>captureJ5ProjectMethodPairs(projects,[{...pair,enMethodId:foreignMethod.id}]),/J5_METHOD_PAIR_MEMBERSHIP/);
  assert.throws(()=>captureJ5ProjectMethodPairs(projects,[pair,{...pair,id:randomUUID()}]),/J5_METHOD_PAIR_MEMBERSHIP/);
  projects[0].methods.zh.shift();
  assert.throws(()=>captureJ5ProjectMethodPairs(projects,[pair]),/J5_METHOD_PAIR_MEMBERSHIP/);
});
