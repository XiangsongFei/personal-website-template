import assert from 'node:assert/strict';
import test from 'node:test';
import {compareInstants,instantMicros,waitForServerExpiry,waitForTrustedEpoch} from '../scripts/s411-share/clock.mjs';

test('timestamps retain microseconds and compare across UTC and non-UTC sessions',()=>{
  const utc='2026-11-30T09:00:00.123456Z';
  for(const local of ['2026-11-30T17:00:00.123456+08:00','2026-11-30 14:45:00.123456+0545',
    '2026-11-30T03:30:00.123456-05:30'])compareInstants(local,utc);
  assert.equal(instantMicros(utc)-instantMicros('2026-11-30T09:00:00.123455Z'),1n);
  assert.equal(instantMicros('2026-11-01T01:30:00-05:00')-instantMicros('2026-11-01T01:30:00-04:00'),3_600_000_000n);
  for(const value of ['2026-11-30T09:00:00','2026-02-30T09:00:00Z','2026-11-30T09:00:00+25:00',
    '2026-11-30T09:00:00.1234567Z'])assert.throws(()=>instantMicros(value));
});

test('expiry waits round up for scheduling and reject a clock one microsecond early',async()=>{
  const before={at:'2026-11-30T09:00:00.000001Z',expiresAt:'2026-11-30T17:00:00.000002+08:00'};
  const early='2026-11-30T09:00:00.000001Z';
  await assert.rejects(waitForTrustedEpoch({before,read:()=>({...before,at:early}),pause(ms){assert.equal(ms,301);}}),
    /SHARE_SERVER_EXPIRY_NOT_REACHED/);
  const observations=[before.at,'2026-11-30T09:00:00.000002Z'];
  await waitForServerExpiry(before.expiresAt,{observe:()=>observations.shift(),pause(ms){assert.equal(ms,251);}});
});
