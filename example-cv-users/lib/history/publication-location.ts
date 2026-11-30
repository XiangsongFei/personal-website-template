export type HistoryTab = 'activity'|'versions';

export function publicationHistoryHref(tab:HistoryTab){
  return '/dashboard/history?history=publication&tab='+tab;
}

export function publicationHistoryTab(query:Readonly<Record<string,string|string[]|undefined>>):HistoryTab|undefined{
  if(query.history!=='publication')return;
  const tab=query.tab;
  if(tab==='activity'||tab==='versions')return tab;
}
