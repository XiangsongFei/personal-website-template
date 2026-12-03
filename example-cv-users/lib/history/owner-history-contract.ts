import {deny,exact} from '../business/protocol.mjs';
import {historyQuery,parseHistoryPage,parseVersionDetail,type HistoryView} from './projection.ts';

export const ownerHistoryOrigin='https://owner-history.internal.example-cv.com';
export const ownerHistoryRoutine='owner_read_history';
export const ownerHistoryResponseLimit=1_600_000;
type OwnerHistoryCall={view_key:HistoryView;args:Record<string,string>};

export function readOwnerHistoryCall(value:unknown):OwnerHistoryCall{
  const {view_key,args}=exact(value,['view_key','args']);
  if(view_key!=='activity'&&view_key!=='versions'&&view_key!=='version')return deny('INVALID_INPUT',400);
  if(view_key==='version'){
    const {id}=exact(args,['id']);
    historyQuery(view_key,new URLSearchParams(),id);
    return {view_key,args:{id}};
  }
  if(!args||Object.getPrototypeOf(args)!==Object.prototype)return deny('INVALID_INPUT',400);
  const query=new URLSearchParams();
  for(const [key,input] of Object.entries(args)){
    if(typeof input!=='string')return deny('INVALID_INPUT',400);
    query.set(key,input);
  }
  const checked=historyQuery(view_key,query);
  return {view_key,args:checked};
}

export function readOwnerHistoryReply(value:unknown,{view_key,args}:OwnerHistoryCall){
  if(view_key==='version'){
    const row=exact(value,['version','content','current']);
    parseVersionDetail(row,args.id);
    return row;
  }
  const row=exact(value,['items','next']);
  parseHistoryPage(row,view_key);
  return row;
}
