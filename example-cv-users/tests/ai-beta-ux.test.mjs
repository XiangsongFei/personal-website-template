import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {acceptAiNotice,aiNoticeVersion,chooseSmartTranslation,hasAiNotice,hasSmartTranslation}
  from '../lib/ai/browser-preferences.ts';
import {createInlineRequests,pausesInline} from '../lib/ai/inline-requests.ts';
import {needsTranslationReview} from '../lib/ai/review-gate.ts';

test('first notice is per account and per version; automatic translation is a separate opt-in',()=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const rows=new Map(),a='a'.repeat(64),b='b'.repeat(64);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),
  }});
  try{
    chooseSmartTranslation(a,true);
    assert.equal(hasSmartTranslation(a),false);
    acceptAiNotice(a);
    assert.equal(hasAiNotice(a),true);
    assert.equal(hasSmartTranslation(a),false);
    chooseSmartTranslation(a,true);
    assert.equal(hasSmartTranslation(a),true);
    assert.equal(hasAiNotice(b),false);
    assert.equal(hasSmartTranslation(undefined),false);
    const notice=[...rows.keys()].find(k=>k.endsWith(':notice'));
    assert.equal(rows.get(notice),aiNoticeVersion);
    rows.set(notice,'older-version');
    assert.equal(hasAiNotice(a),false);
    assert.equal(hasSmartTranslation(a),false);
    acceptAiNotice(a);
    chooseSmartTranslation(a,false);
    assert.equal(hasAiNotice(a),true);
    assert.equal(hasSmartTranslation(a),false);
    assert.ok([...rows.values()].every(v=>[aiNoticeVersion,'off'].includes(v)));
  }finally{
    if(original)Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  }
});

test('queued identical work shares result, while stale inputs never dispatch', async()=>{
  const queue=createInlineRequests();
  let sends=0,release;
  const first=queue.run('scoped-fingerprint',()=>true,async()=>{
    sends++;
    await new Promise(resolve=>{release=resolve;});
    return {text:'ghost'};
  });
  const duplicate=queue.run('scoped-fingerprint',()=>true,async()=>{sends++;return {text:'new'};});
  release();
  assert.deepEqual(await first,{text:'ghost'});
  assert.deepEqual(await duplicate,{text:'ghost'});
  assert.equal(sends,1);
  assert.deepEqual(await queue.run('stale',()=>false,()=>{throw Error('sent');}),{text:''});
  queue.clear();
  assert.equal(queue.get('scoped-fingerprint'),undefined);
});

test('rate limits recover on next edit after bounded backoff, never automatically',async()=>{
  let now=100_000,sends=0;
  const queue=createInlineRequests(()=>now);
  const limited=async()=>{sends++;return {state:'rate-limited'};};
  assert.equal(pausesInline('rate-limited'),false);
  assert.equal(pausesInline('quota'),true);
  assert.deepEqual(await queue.run(undefined,()=>true,limited),{state:'rate-limited'});
  now+=4_999;
  assert.deepEqual(await queue.run(undefined,()=>true,limited),{state:'rate-limited'});
  assert.equal(sends,1);
  now++;
  assert.equal(sends,1);
  assert.deepEqual(await queue.run(undefined,()=>true,async()=>{sends++;return {text:'ok'};}),{text:'ok'});
  assert.equal(sends,2);
});

test('empty-short suggestions can be adopted without review; long, existing and flagged suggestions cannot',()=>{
  assert.equal(needsTranslationReview('','brief'),false);
  assert.equal(needsTranslationReview('','x'.repeat(66)),true);
  assert.equal(needsTranslationReview('existing','short'),true);
  assert.equal(needsTranslationReview('','short',['verify']),true);
});
test('keyboard integration targets the suggestion field and retains IME and overwrite guards',()=>{
  const code=readFileSync(new URL('../app/_components/inline-translation.tsx',import.meta.url),'utf8');
  assert.match(code,/event\.nativeEvent\.isComposing/);
  assert.match(code,/event\.key==='Escape'/);
  assert.match(code,/event\.key!=='Tab'\|\|suggestion\.source===source/);
  assert.match(code,/needsTranslationReview\(suggestion\.before\[source\]/);
});
