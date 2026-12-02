import assert from 'node:assert/strict';

export function j4CloseWindow(minutes,clock=()=>performance.now()){
  assert.ok(Number.isSafeInteger(minutes)&&minutes>0,'J4_CLOSE_WINDOW_LIMIT');
  const limitMs=minutes*60_000;
  let began;
  return {
    start(){began??=clock();},
    finish(){
      assert.notEqual(began,undefined,'J4_CLOSE_WINDOW_NOT_STARTED');
      const elapsedMs=clock()-began;
      assert.ok(Number.isFinite(elapsedMs)&&elapsedMs>=0,'J4_CLOSE_WINDOW_CLOCK');
      return {elapsedMs,limitMs,withinLimit:elapsedMs<=limitMs};
    },
  };
}
