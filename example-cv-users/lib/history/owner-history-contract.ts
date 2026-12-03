import {deny,exact} from '../business/protocol.mjs';
import {historyQuery,parseHistoryPage,parseVersionDetail,type HistoryView} from './projection.ts';

export const ownerHistoryOrigin='https://owner-history.internal.example-cv.com';
export const ownerHistoryRoutine='owner_read_history';
export const ownerHistoryResponseLimit=1_600_000;
type OwnerHistoryCall={view_key:HistoryView;args:Record<string,string>};

export function readOwnerHistoryCall(value:unknown):OwnerHistoryCall{
  const {view_key,args}=exact(value,['view_key','args']);
  if(view_key!=='activity'&&view_key!=='versions'&&view_key!=='version')return deny('INVALID_INPUT',400);
  if(!args||Object.getPrototypeOf(args)!==Object.prototype)return deny('INVALID_INPUT',400);
  const {include_publication:flag,...fields}=args;
  if(flag!==undefined&&flag!=='yes')return deny('INVALID_INPUT',400);
  const publishing=flag==='yes';
  const query=new URLSearchParams();
  let id:string|undefined;
  if(view_key==='version')id=exact(fields,['id']).id;
  else for(const [key,input] of Object.entries(fields)){
    if(typeof input!=='string')return deny('INVALID_INPUT',400);
    query.set(key,input);
  }
  const checked=historyQuery(view_key,query,id,publishing);
  return {view_key,args:publishing?{...checked,include_publication:'yes'}:checked};
}

export function readOwnerHistoryReply(value:unknown,{view_key,args}:OwnerHistoryCall){
  const publishing=args.include_publication==='yes';
  if(view_key==='version'){
    const row=exact(value,['version','content','current']);
    parseVersionDetail(row,args.id,publishing);
    return row;
  }
  const row=exact(value,['items','next']);
  parseHistoryPage(row,view_key,publishing);
  return row;
}
