import {deny,exact,uuid} from '../business/protocol.mjs';

export const methodPairsPath='/api/project-method-pairs';
export type PersistedMethodPair={id:string;projectId:string;zhMethodId:string;enMethodId:string};
export type MethodPairSnapshot={siteId:string;revision:number;projectRevision:number;pairs:PersistedMethodPair[]};
export type MethodPairCommand={siteId:string;requestId:string;expectedRevision:number;projectRevision:number;pairs:PersistedMethodPair[]};
export const methodPairMarker=(scope:string)=>'ecv:j5-method-pairs:'+scope;

export function parsePersistedMethodPairs(value:unknown):PersistedMethodPair[] {
  if(!Array.isArray(value))return deny('INVALID_INPUT',400);
  const ids=new Set<string>(), zhIds=new Set<string>(), enIds=new Set<string>();
  const pairs=value.map(item=>{
    const {id,projectId,zhMethodId,enMethodId}=exact(item,['id','projectId','zhMethodId','enMethodId']);
    if(![id,projectId,zhMethodId,enMethodId].every(uuid)||zhMethodId===enMethodId||
      ids.has(id)||zhIds.has(zhMethodId)||enIds.has(enMethodId))return deny('INVALID_INPUT',400);
    ids.add(id);
    zhIds.add(zhMethodId);
    enIds.add(enMethodId);
    return {id,projectId,zhMethodId,enMethodId};
  });
  return pairs.sort((left,right)=>left.id.localeCompare(right.id));
}

function revision(value:unknown, minimum:number, maximum=Number.MAX_SAFE_INTEGER):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<minimum||value>maximum)
    return deny('INVALID_INPUT',400);
  return value;
}

export function parseMethodPairSnapshot(value:unknown):MethodPairSnapshot {
  const row=exact(value,['siteId','revision','projectRevision','pairs']);
  if(!uuid(row.siteId))return deny('INVALID_INPUT',400);
  const links=parsePersistedMethodPairs(row.pairs),rev=revision(row.revision,0),projects=revision(row.projectRevision,0);
  if(links.length&&(!rev||!projects))return deny('INVALID_INPUT',400);
  return {siteId:row.siteId,revision:rev,projectRevision:projects,pairs:links};
}

export function parseMethodPairCommand(value:unknown):MethodPairCommand {
  const row=exact(value,['siteId','requestId','expectedRevision','projectRevision','pairs']);
  if(!uuid(row.siteId)||!uuid(row.requestId))return deny('INVALID_INPUT',400);
  return {siteId:row.siteId,requestId:row.requestId,
    expectedRevision:revision(row.expectedRevision,0,Number.MAX_SAFE_INTEGER-1),
    projectRevision:revision(row.projectRevision,1),pairs:parsePersistedMethodPairs(row.pairs)};
}
