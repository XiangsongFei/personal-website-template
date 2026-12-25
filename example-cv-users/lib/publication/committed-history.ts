import {deny,exact,uuid} from '../business/protocol.mjs';
import {parseVersionMaterial} from '../editor/site-version-persistence.ts';
import {j6OwnerPath} from './j6-release-contract.ts';
import {publicAddress,type PublicRoute} from './workspace-site.ts';
import type {HistoryTab} from '../history/publication-location.ts';
import type {LinksDraft} from '../editor/site-links.ts';

export const publicationHistoryPath=j6OwnerPath+'/history';
export const committedHistoryActions=['history-list','history-detail'] as const;
export type CommittedHistoryAction=typeof committedHistoryActions[number];
export const isCommittedHistoryAction=(v:unknown):v is CommittedHistoryAction=>committedHistoryActions.includes(v as CommittedHistoryAction);
export type HistoryListCommand={tab:HistoryTab;before:number|null};
export type HistoryDetailCommand={revision:number};
export type HistoryCommand=HistoryListCommand|HistoryDetailCommand;
const rev=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
export function readHistoryCommand(action:CommittedHistoryAction,raw:unknown):HistoryCommand{
  if(action==='history-list'){
    const {tab,before}=exact(raw,['tab','before']);
    if(!['activity','versions'].includes(tab)||before!==null&&!rev(before))return deny('INVALID_INPUT',400);
    return {tab,before};
  }
  const {revision}=exact(raw,['revision']);
  if(!rev(revision))return deny('INVALID_INPUT',400);
  return {revision};
}
export type PublicationEntry={revision:number;at:string;action:'publish'|'update'|'withdraw'|'republish';
  address:string;current:boolean;contact:boolean|null;email:boolean|null;links:boolean|null};
export type PublicationHistoryPage={siteId:string;items:PublicationEntry[];next:number|null};
function entry(raw:unknown):PublicationEntry{
  const r=exact(raw,['revision','at','action','slug','routeState','current','contact','email','links']);
  const address=publicAddress(r.slug,r.routeState as PublicRoute);
  if(!rev(r.revision)||typeof r.at!=='string'||new Date(r.at).toISOString()!==r.at||
    !['publish','update','withdraw','republish'].includes(r.action)||!address||typeof r.current!=='boolean'||
    (r.action==='publish')!==(r.revision===1)||
    (r.action==='withdraw'?(r.current||[r.contact,r.email,r.links].some(x=>x!==null)):
      [r.contact,r.email,r.links].some(x=>typeof x!=='boolean')))throw Error('INVALID_PUBLICATION_HISTORY');
  return {revision:r.revision,at:r.at,action:r.action,address,current:r.current,contact:r.contact,email:r.email,links:r.links};
}
export function readHistoryPage(raw:unknown,target:string,command:HistoryListCommand):PublicationHistoryPage{
  const r=exact(raw,['siteId','items','next']);
  if(!uuid(target)||r.siteId!==target||!Array.isArray(r.items)||r.items.length>20||
    (r.next!==null&&(!rev(r.next)||r.items.length!==20)))throw Error('INVALID_PUBLICATION_HISTORY');
  const items:PublicationEntry[]=r.items.map(entry);
  if(items.some((x,i)=>command.before!==null&&x.revision>=command.before||
      i>0&&x.revision>=items[i-1].revision||command.tab==='versions'&&x.action==='withdraw')||
    items.filter(x=>x.current).length>1||r.next!==null&&r.next!==items.at(-1)?.revision)
    throw Error('INVALID_PUBLICATION_HISTORY');
  return {siteId:target,items,next:r.next};
}
export function readHistoryDetail(raw:unknown,target:string,command:HistoryDetailCommand){
  const r=exact(raw,['siteId','entry','snapshot']);
  const item=entry(r.entry);
  if(r.siteId!==target||item.revision!==command.revision||item.action==='withdraw')throw Error('INVALID_PUBLICATION_HISTORY');
  const {basis,text,appearance,files,methodPairs}=parseVersionMaterial(r.snapshot,target);
  if(files.length||methodPairs.length||basis.files||basis.methodPairs||
    text.sections.some(row=>row.revision>0&&(row.section==='contact'&&!item.contact||row.section==='links'&&!item.links&&!item.email))||
    appearance?.hidden.some(key=>key==='introduction'?basis.introduction!==0:!!basis.sections[key]))
    throw Error('INVALID_PUBLICATION_HISTORY');
  const {shared,translations}=text.sections.find(row=>row.section==='links')!.content as LinksDraft;
  if(!item.email&&(shared.email||shared.emailLabel)||
     !item.links&&(shared.github||shared.githubLabel||shared.linkedInLabel||shared.linkedInDisplayName||
       Object.values(translations).some(fields=>fields?.linkedInHref||fields?.linkedInLabel)))throw Error('INVALID_PUBLICATION_HISTORY');
  return {siteId:target,entry:item,text,appearance};
}
export type PublicationHistoryDetail=ReturnType<typeof readHistoryDetail>;
