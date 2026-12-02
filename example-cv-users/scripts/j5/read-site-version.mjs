import {isDeepStrictEqual} from 'node:util';
import {deny,exact,uuid} from '../../lib/business/protocol.mjs';
import {optionalPreviewSections} from '../../lib/editor/preview-appearance.ts';
import {compareHistory} from '../../lib/history/model.ts';
import {contentFromRevision} from '../../lib/history/projection.ts';
import {captureJ5SiteVersion,j5DraftBasis} from './site-version-contract.mjs';

function validateVersion(row,siteId,id){
  if(row?.siteId!==siteId||(id!==null&&row.id!==id)){
    if(id===null)deny('DRAFT_UNAVAILABLE',503);
    deny('VERSION_UNAVAILABLE',404);
  }
  const {text,appearance,methodPairs,files}=row;
  let normalized;
  try{
    normalized=captureJ5SiteVersion({
      id:id??siteId,name:id===null?'Current saved draft':row.name,saved:text,
      appearance:appearance.revision===0?undefined:{...appearance,siteId},
      methodPairs:{...methodPairs,siteId},files:{...files,siteId},
    });
  }catch{
    deny('HISTORY_UNAVAILABLE',503);
  }
  if(normalized.siteId!==siteId||!isDeepStrictEqual(appearance,normalized.appearance))deny('HISTORY_UNAVAILABLE',503);
  return normalized;
}

function appearanceFields({palette,font,layout,hidden,customColors,customFonts}){
  return [
    {key:'palette',value:palette},{key:'font',value:font},{key:'layout',value:layout},
    {key:'background',value:customColors.background},{key:'accent',value:customColors.accent},
    {key:'customFont',locale:'zh',value:customFonts.zh},{key:'customFont',locale:'en',value:customFonts.en},
    {key:'headingFont',value:customFonts.heading},
    ...optionalPreviewSections.map(section=>({key:'visibility:'+section,value:hidden.includes(section)?'hidden':'visible'})),
  ];
}

function view(version,id){
  const {text,appearance,methodPairs,files}=version;
  const {record}=text.introduction;
  const introduction=contentFromRevision('introduction',{schema_version:1,entries:record?[record]:[]});
  return {
    ...(id===null?{source:'current-saved',id:null}:{source:'named',id,name:version.name}),
    basis:j5DraftBasis(version),
    sections:{introduction,...Object.fromEntries(text.sections.map(({section,content})=>
      [section,contentFromRevision(section,content)]))},
    appearance:{fields:appearanceFields(appearance.appearance),groups:[],files:[]},
    methodPairs:{fields:[],groups:[{key:'project-method-pairs',items:methodPairs.entries.map(pair=>({
      id:pair.id,fields:[{key:'projectId',value:pair.projectId},
        {key:'methodId',locale:'zh',value:pair.zhMethodId},{key:'methodId',locale:'en',value:pair.enMethodId}],
    }))}],files:[]},
    files:files.references.map(({slot,size})=>({slot,size})),
  };
}

function compareFileReferences(before,after){
  const prior=new Map(before.map(ref=>[ref.slot,ref]));
  const current=new Map(after.map(ref=>[ref.slot,ref]));
  return [...new Set([...prior.keys(),...current.keys()])].sort().flatMap(slot=>{
    const left=prior.get(slot),right=current.get(slot);
    if(isDeepStrictEqual(left,right))return [];
    return [{slot,action:left?right?'replaced':'removed':'attached'}];
  });
}

// The adapter provides the current saved draft from one consistent site view.
// History authorization grants access to these projections and file metadata.
export async function readJ5SiteVersionComparison(repo,scope,input){
  const {uid,sid,siteId}=exact(scope,['uid','sid','siteId']);
  const {beforeId,afterId}=exact(input,['beforeId','afterId']);
  if(![uid,sid,siteId,beforeId].every(uuid)||(afterId!==null&&!uuid(afterId)))deny('INVALID_INPUT',400);
  const subject={uid,sid,siteId};
  return repo.transaction(siteId,async tx=>{
    if(!await tx.authorizeHistory(subject))deny();
    const left=validateVersion(await tx.siteVersion(beforeId),siteId,beforeId);
    const right=afterId===beforeId?left:validateVersion(
      afterId===null?await tx.currentDraft():await tx.siteVersion(afterId),siteId,afterId);
    const before=view(left,beforeId),after=view(right,afterId);
    const sectionChanges=Object.fromEntries(Object.keys(before.sections).map(section=>
      [section,compareHistory(before.sections[section],after.sections[section])]));
    const changes={sections:sectionChanges,appearance:compareHistory(before.appearance,after.appearance),
      methodPairs:compareHistory(before.methodPairs,after.methodPairs),
      files:compareFileReferences(left.files.references,right.files.references)};
    if(!await tx.authorizeHistory(subject))deny();
    return {before,after,changes,cacheControl:'private, no-store'};
  });
}
