import test from 'node:test';
import assert from 'node:assert/strict';
import {announceSavedPreviewChange,watchSavedPreviewChanges} from '../lib/editor/saved-preview-change.ts';

test('S5 text-only preview invalidates only for the correct workspace and unregisters',t=>{
  globalThis.window=new EventTarget();
  let count=0;
  const stop=watchSavedPreviewChanges('alpha',false,()=>count++);
  t.after(stop);
  t.after(()=>{delete globalThis.window;});
  announceSavedPreviewChange('other','text');
  announceSavedPreviewChange('alpha','files');
  assert.equal(count,0);
  announceSavedPreviewChange('alpha','text');
  assert.equal(count,1);
  stop();
  announceSavedPreviewChange('alpha','text');
  assert.equal(count,1);
});

test('S5 tab receives only a scoped invalidation, never draft or AI text',{timeout:3000},async t=>{
  globalThis.window=new EventTarget();
  const channel=new BroadcastChannel('ecv-workspace-saved-preview');
  t.after(()=>channel.close());
  const message=new Promise(resolve=>{channel.onmessage=e=>resolve(e.data);});
  announceSavedPreviewChange('alpha','text');
  assert.deepEqual(await message,{scope:'alpha',kind:'text'});
  let calls=0;
  const changed=new Promise(resolve=>t.after(watchSavedPreviewChanges('alpha',false,()=>resolve(++calls))));
  t.after(()=>{delete globalThis.window;});
  channel.postMessage({scope:'other',kind:'text'});
  channel.postMessage({scope:'alpha',kind:'text'});
  assert.equal(await changed,1);
});
