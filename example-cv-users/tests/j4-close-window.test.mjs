import assert from 'node:assert/strict';
import {test} from 'node:test';
import {j4CloseWindow} from '../scripts/j4/close-window.mjs';

test('J4 cleanup starts its own wall clock once and records a late close without interrupting cleanup',()=>{
  let clock=100;
  const window=j4CloseWindow(15,()=>clock);
  assert.throws(()=>window.finish(),/J4_CLOSE_WINDOW_NOT_STARTED/);
  window.start();
  clock+=900_000;
  window.start();
  assert.deepEqual(window.finish(),{elapsedMs:900_000,limitMs:900_000,withinLimit:true});
  clock++;
  assert.deepEqual(window.finish(),{elapsedMs:900_001,limitMs:900_000,withinLimit:false});
});
