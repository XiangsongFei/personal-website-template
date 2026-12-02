import type {parseVersionMaterial} from '../editor/site-version-persistence';
import {contentFromRevision} from './projection';
import type {Content} from './model';

export function siteVersionContent(snapshot:ReturnType<typeof parseVersionMaterial>):Content{
  const {text,appearance,methodPairs,files,basis}=snapshot;
  const result:Content={fields:[],groups:[],files:files.map(file=>({slot:file.slot,name:file.displayName,version:file.nativeVersion}))};
  const sections=[
    {section:'introduction' as const,content:{schema_version:1,entries:text.introduction.record?[text.introduction.record]:[]}},
    ...text.sections,
  ];
  for(const {section,content} of sections){
    const view=contentFromRevision(section,content);
    result.fields.push(...view.fields.map(field=>({...field,key:section+'/'+field.key})));
    result.groups.push(...view.groups.map(group=>({...group,key:section+'/'+group.key})));
  }
  if(appearance){
    result.fields.push(...Object.entries({
      palette:appearance.palette,font:appearance.font,layout:appearance.layout,hidden:appearance.hidden.join(', '),
      background:appearance.customColors.background,accent:appearance.customColors.accent,
      chineseFont:appearance.customFonts.zh,englishFont:appearance.customFonts.en,headingFont:appearance.customFonts.heading,
    }).map(([key,value])=>({key:'appearance/'+key,value})));
  }
  if(methodPairs.length)result.groups.push({key:'method-pairs',items:methodPairs.map(pair=>({
    id:pair.id,fields:['projectId','zhMethodId','enMethodId'].map(key=>({key,value:pair[key as keyof typeof pair]})),
  }))});
  // No private Storage path, permit, or write key is represented in history.
  result.fields.push({key:'files/revision',value:String(basis.files)});
  return result;
}
