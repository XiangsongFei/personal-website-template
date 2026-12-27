// An owner-only ledger must never be used as a team-wide status object.
// These flags describe the last confirmed snapshot. The signed operation
// rechecks the actual allowance under the organization's transaction lock.
type Snapshot = {
  provisioned: boolean;
  limit: number | null;
  used: number;
  active: number;
  slots: number | null;
  expires: string | null;
};
const blocked = { create: false, activate: false, prepare: false, execute: false };

export function taskCapacity(snapshot: Snapshot | undefined, deadline: number | boolean) {
  if (!snapshot) return { ...blocked, reason: 'unverified' };
  const { provisioned, limit, used, active, slots, expires } = snapshot;
  if (!provisioned) return { ...blocked, reason: 'unavailable' };
  if (provisioned !== true || typeof expires !== 'string' ||
      !Number.isFinite(Date.parse(expires)) || (typeof deadline !== 'boolean' && !Number.isFinite(deadline)) ||
      limit === null || slots === null ||
      ![limit, used, active, slots].every(n => Number.isSafeInteger(n) && n >= 0))
    return { ...blocked, reason: 'unverified' };
  // The UI subscribes to expiry; the event handler also checks the clock.
  const expired = typeof deadline === 'boolean' ? deadline : Date.parse(expires) <= deadline;
  if (expired || used > limit)
    return { ...blocked, reason: 'unavailable' };
  const units = used < limit;
  // Activating consumes a slot, not another unit. An existing confirmation
  // has already been charged, and may still be executed at the monthly limit.
  return {
    create: units,
    activate: active < slots,
    prepare: units && active <= slots && slots > 0,
    execute: active <= slots && slots > 0,
    reason: !units ? 'exhausted' : active >= slots ? 'full' : 'available',
  };
}
export type TaskCapacity = ReturnType<typeof taskCapacity>;
