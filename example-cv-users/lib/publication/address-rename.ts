import {deny,exact,uuid} from '../business/protocol.mjs';
import {normalizeSlug,publicAddress,type PublicRoute} from './workspace-site.ts';

export const renameActions=['rename-status','rename-check','rename','rename-receipt'] as const;
export type RenameAction=typeof renameActions[number];
export type RenameCommand={slug:string;oldSlug:string;oldState:PublicRoute;publicationRevision:number;
  snapshotId:string|null;requestId:string;accept:true};
export type RenameReceipt={state:'confirmed';siteId:string;requestId:string;slug:string;publicationRevision:number;snapshotId:string|null};
export function isRenameAction(value:unknown):value is RenameAction{return renameActions.includes(value as RenameAction);}
export function readRenameCommand(action:RenameAction,raw:unknown):null|{slug:string}|RenameCommand{
  if(action==='rename-status'){if(raw!==null)return deny('INVALID_INPUT',400);return null;}
  if(action==='rename-check'){
    const {slug}=exact(raw,['slug']);
    if(!slug||normalizeSlug(slug)!==slug)return deny('INVALID_INPUT',400);
    return {slug};
  }
  const row=exact(raw,['slug','oldSlug','oldState','publicationRevision','snapshotId','requestId','accept']);
  if(!row.slug||normalizeSlug(row.slug)!==row.slug||!publicAddress(row.oldSlug,row.oldState)||
    row.oldSlug===row.slug||!Number.isSafeInteger(row.publicationRevision)||row.publicationRevision<0||
    (row.snapshotId!==null&&(!uuid(row.snapshotId)||row.publicationRevision===0))||!uuid(row.requestId)||row.accept!==true)
    return deny('INVALID_INPUT',400);
  return row as RenameCommand;
}
export function readRenameReply(action:RenameAction,raw:unknown,target:string,command:ReturnType<typeof readRenameCommand>):
  {enabled:boolean}|{available:boolean}|{state:'unknown'}|RenameReceipt{
  if(action==='rename-status'||action==='rename-check'){
    const key=action==='rename-status'?'enabled':'available',row=exact(raw,[key]);
    if(typeof row[key]!=='boolean')throw Error('INVALID_ADDRESS_REPLY');
    return row;
  }
  if(action==='rename-receipt'&&(raw as {state?:unknown})?.state==='unknown'){
    exact(raw,['state']);return {state:'unknown'};
  }
  const result=exact(raw,['state','siteId','requestId','slug','publicationRevision','snapshotId']);
  if(!command||!('requestId' in command)||result.state!=='confirmed'||result.siteId!==target||
    result.requestId!==command.requestId||result.slug!==command.slug||result.publicationRevision!==command.publicationRevision||
    result.snapshotId!==command.snapshotId)throw Error('INVALID_ADDRESS_RECEIPT');
  return result;
}
