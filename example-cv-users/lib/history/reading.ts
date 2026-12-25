import type {Activity, Version} from './model.ts';

// Presentation only: persisted timestamps, ordering and cursor contracts stay UTC.
export const BEIJING_TIME_ZONE = 'Asia/Shanghai';
export const beijingZoneLabel = (locale: string) => locale==='zh'||locale.startsWith('zh-')?'北京时间':'Beijing time (UTC+8)';
const calendar = new Intl.DateTimeFormat('en-CA', {calendar:'gregory',numberingSystem:'latn',
  timeZone:BEIJING_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'});
export function beijingDay(date: string | Date) {
  const part=Object.fromEntries(calendar.formatToParts(new Date(date)).map(({type,value})=>[type,value]));
  return part.year.padStart(4,'0')+'-'+part.month+'-'+part.day;
}
function shiftDay(day: string, amount: number) {
  const date=new Date(day+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+amount);
  return date.toISOString().slice(0,10);
}
export type DateFilter = 'all' | 'week' | 'month' | 'custom';
export type HistoryDateRange={from:string;through:string};

export function historyDateRange(mode: DateFilter, custom: HistoryDateRange, now = new Date()) {
  if (mode === 'custom') return custom;
  if (mode === 'all') return {from: '', through: ''};
  const through=beijingDay(now);
  return {from:shiftDay(through,mode==='week'?-6:-29),through};
}
export function inBeijingDateRange(at:string|Date,{from,through}:HistoryDateRange){
  const day=beijingDay(at);
  return (!from||day>=from)&&(!through||day<=through);
}
// Legacy owner-history RPC accepts inclusive UTC dates only. Request the
// smallest covering UTC calendar envelope, then filter the returned owner
// rows by the exact Beijing dates. The original cursor is forwarded unchanged.
export function historyUtcEnvelope({from,through}:HistoryDateRange):HistoryDateRange{
  return {from:from?shiftDay(from,-1):'',through};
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
