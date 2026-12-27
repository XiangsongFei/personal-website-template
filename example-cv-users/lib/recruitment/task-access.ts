// A read-only hint for the current team, never authority to write. Do not
// expand this object with balances, member references or historical usage.
const reasons = [
  'ready', 'unallocated', 'expired', 'exhausted', 'slots_full',
  'task_limit', 'unavailable',
] as const;
const flags = [
  'create', 'activate', 'prepare', 'execute', 'taskLimitReached',
  'slotsFull', 'expired', 'contactOwner',
] as const;
export type TaskAccess = Record<(typeof flags)[number], boolean> & {
  reason: (typeof reasons)[number];
  validUntil: string;
};

export function validTaskAccess(value: unknown): value is TaskAccess {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as TaskAccess;
  if (Object.keys(row).length !== flags.length + 2 ||
      !Object.hasOwn(row, 'validUntil') || typeof row.validUntil !== 'string' ||
      !Number.isFinite(Date.parse(row.validUntil)) ||
      !Object.hasOwn(row, 'reason') || !reasons.includes(row.reason) ||
      !flags.every(k => Object.hasOwn(row, k) && typeof row[k] === 'boolean'))
    return false;
  if (row.expired !== (row.reason === 'expired') ||
      row.create && row.taskLimitReached || row.activate && row.slotsFull ||
      row.prepare && !row.execute) return false;
  switch (row.reason) {
    case 'unallocated':
    case 'expired':
    case 'unavailable':
      return row.contactOwner && !row.create && !row.activate && !row.prepare && !row.execute;
    case 'exhausted':
      return row.contactOwner && !row.create && !row.prepare;
    case 'slots_full':
      return row.slotsFull && !row.activate;
    case 'task_limit':
      return row.taskLimitReached && !row.create;
    case 'ready':
      return !row.taskLimitReached && !row.slotsFull && !row.contactOwner && row.create && row.activate;
  }
}
