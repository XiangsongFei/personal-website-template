// UI adapter for the existing HistoryWorkspace; no asset/publication capabilities.
import {workspaceScopeHeader} from '../editor/introduction-dto.ts';
import {contentFromRevision} from './projection.ts';
import {historyCommand,privateTextHistoryPath,privateTextHistoryPolicy} from './v41-contract.ts';
import {compareHistory} from './model.ts';

export type PrivateTextHistoryCommand=ReturnType<typeof historyCommand>;
export type PrivateTextSection=PrivateTextHistoryCommand['section'];
export type PrivateTextRevision={revision:number;savedAt:string;action?:'save'|'restore'|'unknown';sourceRevision?:number|null};
export type PrivateTextPage={siteId:string;section:PrivateTextSection;items:PrivateTextRevision[];next:number|null};
export type PrivateTextRecord={siteId:string;section:PrivateTextSection;revision:number;content:unknown};
export type PrivateTextComparison=PrivateTextRecord&{currentRevision:number;currentContent:unknown};
export type PrivateTextRestoreReceipt={
  siteId:string;section:PrivateTextSection;requestId:string;sourceRevision:number;revision:number;state:'restored'|'unchanged'
};
type Outcomes={
  list:PrivateTextPage;list_activity:PrivateTextPage;list_saves:PrivateTextPage;list_restores:PrivateTextPage;detail:PrivateTextRecord;compare:PrivateTextComparison;restore:PrivateTextRestoreReceipt
};
export type PrivateTextRestoreCommand=PrivateTextHistoryCommand&{operation:'restore'};
function comparison(raw:PrivateTextComparison){
  const current=contentFromRevision(raw.section,raw.currentContent), historical=contentFromRevision(raw.section,raw.content);
  return {raw,current,historical,changes:compareHistory(current,historical)};
}
export class PrivateTextHistoryError extends Error {
  readonly status:number;
  readonly code:string;
  constructor(status:number,code:string){super(code);this.status=status;this.code=code;}
}
export function createPrivateTextHistoryClient(scope:string,target:string,section:PrivateTextSection,fetcher=globalThis.fetch){
  const command=<K extends keyof Outcomes>(operation:K,source_revision:number|null=null,basis:number|null=null,request_id:string|null=null)=>
    ({...historyCommand({target,section,operation,source_revision,basis,request_id}),operation});
  async function run<K extends keyof Outcomes>(cmd:PrivateTextHistoryCommand & {operation:K},signal?:AbortSignal):Promise<Outcomes[K]>{
    if(cmd.target!==target||cmd.section!==section)throw new PrivateTextHistoryError(409,'WORKSPACE_CHANGED');
    const checked=historyCommand(cmd);
    const response=await fetcher(privateTextHistoryPath,{method:'POST',credentials:'same-origin',cache:'no-store',
      redirect:'error',signal,headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope},body:JSON.stringify(checked)});
    if(!response.ok){
      const error=await response.json().catch(()=>null);
      const code=error&&typeof error==='object'&&'code' in error&&typeof error.code==='string'?error.code:'COMMIT_UNKNOWN';
      throw new PrivateTextHistoryError(response.status,code);
    }
    if(response.headers.get(workspaceScopeHeader)!==scope)throw new PrivateTextHistoryError(409,'WORKSPACE_CHANGED');
    return privateTextHistoryPolicy.readReply(await response.json(),checked) as Outcomes[K];
  }
  return {
    list:(before:number|null=null,signal?:AbortSignal)=>run(command('list',before),signal),
    listActivity:(action:'all'|'save'|'restore',before:number|null,signal?:AbortSignal)=>
      run(command(action==='restore'?'list_restores':action==='save'?'list_saves':'list_activity',before),signal),
    detail:async(revision:number,signal?:AbortSignal)=>{
      const row=await run(command('detail',revision),signal);
      return {raw:row,content:contentFromRevision(section,row.content)};
    },
    compare:async(revision:number,signal?:AbortSignal)=>comparison(await run(command('compare',revision),signal)),
    prepareRestore:(view:PrivateTextComparison,requestId=crypto.randomUUID()):PrivateTextRestoreCommand=>{
      if(view.siteId!==target||view.section!==section)throw new PrivateTextHistoryError(409,'WORKSPACE_CHANGED');
      return command('restore',view.revision,view.currentRevision,requestId);
    },
    // Recovery uses the exact original prepared command, not a new UUID or revision.
    restore:(attempt:PrivateTextRestoreCommand,signal?:AbortSignal)=>run(attempt,signal)
  };
}
