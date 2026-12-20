import {deny,exact,uuid} from '../business/protocol.mjs';
import {isTextSection,validateTextContent} from '../editor/resume-text.ts';
import {introductionSnapshot} from '../business/introduction-service.mjs';

export const privateTextHistoryPath='/api/sites/history/private-text-v1';
export const privateTextHistoryMode='private-text-v1';
export const privateTextHistoryRoutine='private_text_history';
export const privateTextHistoryResponseLimit=400_000;
const maxRevision=Number.MAX_SAFE_INTEGER;
const isRevision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const listOperations=['list','list_activity','list_saves','list_restores'] as const;
const isList=(op:unknown)=>listOperations.some(value=>value===op);
const invalid=()=>deny('INVALID_INPUT',400) as never;
const unknown=()=>deny('RESULT_UNKNOWN',503) as never;

export function historyCommand(value:unknown){
  const r=exact(value,['target','section','operation','source_revision','basis','request_id']);
  const {target,section,operation,source_revision,basis,request_id}=r;
  if(typeof target!=='string'||!uuid(target)||!(section==='introduction'||isTextSection(section)))return invalid();
  if(operation==='restore'){
    if(!isRevision(source_revision)||!isRevision(basis)||source_revision>=basis||basis>=maxRevision||
      typeof request_id!=='string'||!uuid(request_id))return invalid();
  }else if(!(isList(operation)||operation==='detail'||operation==='compare')||basis!==null||request_id!==null||
    !(isRevision(source_revision)||(isList(operation)&&source_revision===null)))return invalid();
  return {target,section,operation,source_revision,basis,request_id};
}

function historyContent(section:ReturnType<typeof historyCommand>['section'],siteId:string,revision:number,content:unknown){
  if(section==='introduction'){
    const {schema_version,entries}=exact(content,['schema_version','entries']);
    introductionSnapshot({schema_version,site_id:siteId,draft_revision:revision,section_revision:revision,entries},siteId);
    return {schema_version,entries};
  }
  return validateTextContent(section,content);
}

export const privateTextHistoryPolicy={
  routine:privateTextHistoryRoutine,requestLimit:2048,responseLimit:privateTextHistoryResponseLimit,
  readCall:historyCommand,
  readReply(value:unknown,cmd:ReturnType<typeof historyCommand>){
    const {operation,section,target}=cmd;
    if(operation==='restore'){
      const r=exact(value,['siteId','section','state','requestId','sourceRevision','revision']);
      if(r.siteId!==target||r.section!==section||r.requestId!==cmd.request_id||r.sourceRevision!==cmd.source_revision||
        (r.state==='restored'?r.revision!==cmd.basis+1:r.state!=='unchanged'||section!=='introduction'||r.revision!==cmd.basis))return unknown();
      return value;
    }
    if(isList(operation)){
      const {siteId,section:resultSection,items,next}=exact(value,['siteId','section','items','next']);
      if(siteId!==target||resultSection!==section||!Array.isArray(items)||items.length>20)return unknown();
      let previous=cmd.source_revision as number|null;
      for(const item of items){
        const {revision,savedAt,action,sourceRevision}=exact(item,operation==='list'?
          ['revision','savedAt']:['revision','savedAt','action','sourceRevision']);
        if(operation!=='list'&&(
          (action==='restore'?(!isRevision(sourceRevision)||sourceRevision>=revision):
            ((action!=='save'&&action!=='unknown')||sourceRevision!==null))||
          (operation==='list_restores'&&action!=='restore')||(operation==='list_saves'&&action!=='save')))return unknown();
        if(!isRevision(revision)||(previous!==null&&revision>=previous)||typeof savedAt!=='string'||
          savedAt.length>48||!Number.isFinite(Date.parse(savedAt)))return unknown();
        previous=revision;
      }
      if(next!==null&&(items.length!==20||next!==previous))return unknown();
      return value;
    }
    const r=exact(value,operation==='compare'?
      ['siteId','section','revision','content','currentRevision','currentContent']:['siteId','section','revision','content']);
    if(r.siteId!==target||r.section!==section||r.revision!==cmd.source_revision||!isRevision(r.revision))return unknown();
    historyContent(section,target,r.revision,r.content);
    if(operation==='compare'){
      if(!isRevision(r.currentRevision)||r.currentRevision<r.revision)return unknown();
      historyContent(section,target,r.currentRevision,r.currentContent);
    }
    return value;
  }
};
