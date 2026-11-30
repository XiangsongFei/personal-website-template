import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

export const serverUtcSql=`SELECT to_json(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));`;

export async function waitForTrustedEpoch({read,before,signal,pause=wait}){
  assert.ok(Number.isSafeInteger(before.nowMs)&&Number.isSafeInteger(before.expiresMs));
  const remaining=before.expiresMs-before.nowMs;
  assert.ok(remaining>0&&remaining<=60_000,'SHARE_ONE_MINUTE_BOUNDARY_UNEXPECTED');
  await pause(remaining+300,undefined,{signal});
  const after=await read();
  assert.equal(after.expiresMs,before.expiresMs,'SHARE_PERSISTED_EXPIRY_CHANGED');
  assert.ok(after.nowMs>=after.expiresMs,'SHARE_SERVER_EXPIRY_NOT_REACHED');
  return after;
}

export async function waitForServerExpiry(at,{observe,signal,pause=wait}){
  const expires=Date.parse(at);
  assert.ok(Number.isFinite(expires),'SHARE_INVALID_PERSISTED_EXPIRY');
  const before=await observe(serverUtcSql);
  const initial=Date.parse(before);
  assert.ok(Number.isFinite(initial),'SHARE_INVALID_SERVER_CLOCK');
  await pause(Math.max(expires-initial,0)+250,undefined,{signal});
  const after=await observe(serverUtcSql);
  assert.ok(Date.parse(after)>=expires,'SHARE_SERVER_EXPIRY_NOT_REACHED');
  return {before,after,expiresAt:at};
}
