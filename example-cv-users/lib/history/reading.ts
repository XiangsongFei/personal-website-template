import type {Activity, Version} from './model.ts';

export const utcDay = (date: string | Date) => new Date(date).toISOString().slice(0, 10);
export type DateFilter = 'all' | 'week' | 'month' | 'custom';

export function historyDateRange(mode: DateFilter, custom: {from: string; through: string}, now = new Date()) {
  if (mode === 'custom') return custom;
  if (mode === 'all') return {from: '', through: ''};
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (mode === 'week' ? 6 : 29));
  return {from: utcDay(start), through: utcDay(now)};
}

export function historicalOrder(open: Version, other: Version) {
  return Date.parse(other.at) < Date.parse(open.at) ? [other, open] as const : [open, other] as const;
}

export function activityRevisionId(item: Activity, example: boolean) {
  if (!item.versionId || !Number.isSafeInteger(item.revision) || (item.revision ?? 0) < 1) return null;
  if(item.section==='publication'){
    const match=/^publication:([1-9][0-9]{0,15})$/.exec(item.versionId);
    return match&&Number(match[1])<=item.revision!?item.versionId:null;
  }
  return example || item.versionId === item.section + ':' + item.revision ? item.versionId : null;
}
