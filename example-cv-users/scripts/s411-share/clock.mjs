import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

export const serverUtcSql=`SELECT to_json(to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));`;

export function instantMicros(value){
  const parts=typeof value==='string'&&value.match(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d(?::?\d\d)?)$/);
  assert.ok(parts,'Expected a timestamp with an explicit timezone and at most six fractional digits');
  const [,date,time,fraction='',zone]=parts;
  const wall=Date.parse(date+'T'+time+'Z');
  assert.ok(Number.isFinite(wall)&&new Date(wall).toISOString().slice(0,19)===date+'T'+time,'Invalid calendar timestamp');
  const offset=zone.slice(1).replace(':','');
  const hours=zone==='Z'?0:Number(offset.slice(0,2));
  const minutes=offset.length>2?Number(offset.slice(2)):0;
  assert.ok(hours<=23&&minutes<=59,'Invalid timezone offset');
  const correction=(zone.startsWith('-')?-1:1)*(hours*60+minutes)*60_000;
  return BigInt(wall-correction)*1000n+BigInt(fraction.padEnd(6,'0'));
}

export function compareInstants(actual,expected,label){
  assert.equal(instantMicros(actual),instantMicros(expected),label);
}

const roundedWait=micros=>Number((micros+999n)/1000n);

export async function waitForTrustedEpoch({read,before,signal,pause=wait}){
  const expires=instantMicros(before.expiresAt);
  const remaining=expires-instantMicros(before.at);
  assert.ok(remaining>0n&&remaining<=60_000_000n,'SHARE_ONE_MINUTE_BOUNDARY_UNEXPECTED');
  await pause(roundedWait(remaining)+300,undefined,{signal});
  const after=await read();
  compareInstants(after.expiresAt,before.expiresAt,'SHARE_PERSISTED_EXPIRY_CHANGED');
  assert.ok(instantMicros(after.at)>=expires,'SHARE_SERVER_EXPIRY_NOT_REACHED');
  return after;
}

export async function waitForServerExpiry(at,{observe,signal,pause=wait}){
  const expires=instantMicros(at);
  const before=await observe(serverUtcSql);
  const remaining=expires-instantMicros(before);
  await pause(roundedWait(remaining>0n?remaining:0n)+250,undefined,{signal});
  const after=await observe(serverUtcSql);
  assert.ok(instantMicros(after)>=expires,'SHARE_SERVER_EXPIRY_NOT_REACHED');
  return {before,after,expiresAt:at};
}
