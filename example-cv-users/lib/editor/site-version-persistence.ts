import {assetLimit,filename,slotKind} from '../assets/contract.ts';
import {exact,uuid} from '../business/protocol.mjs';
import {parsePersistedAppearance} from './appearance-persistence.ts';
import {parsePersistedMethodPairs} from './method-pair-persistence.ts';
import {emptyTextContent,textSections} from './resume-text.ts';
import {parseSavedPreview} from './saved-preview.ts';

export const siteVersionsPath='/api/site-versions';
const axis=['introduction','appearance','methodPairs','files'] as const;
const revision=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

export function parseSiteVersionBasis(value:unknown,siteId:string) {
  const row=exact(value,['siteId','sections',...axis]);
  const sections=exact(row.sections,textSections);
  if(!uuid(siteId)||row.siteId!==siteId||!axis.every(key=>revision(row[key]))||
    !textSections.every(section=>revision(sections[section])))throw Error('J5_VERSION_BASIS');
  return {siteId,introduction:row.introduction,
    sections:Object.fromEntries(textSections.map(key=>[key,sections[key] as number])),
    appearance:row.appearance,methodPairs:row.methodPairs,files:row.files};
}

export function siteVersionName(value:unknown) {
  if(typeof value!=='string'||/[\x00-\x1f\x7f]/.test(value))throw Error('J5_VERSION_NAME');
  const name=value.trim();
  if(!name||name.length>120)throw Error('J5_VERSION_NAME');
  return name;
}

export function parseVersionMaterial(input:unknown,siteId:string) {
  const envelope=exact(input,['basis','material']);
  const basis=parseSiteVersionBasis(envelope.basis,siteId);
  const raw=exact(envelope.material,['introduction','sections','appearance','methodPairs','files']);
  const introduction=exact(raw.introduction,['schema_version','entries']);
  const sections=exact(raw.sections,textSections);
  if(introduction.schema_version!==1||!Array.isArray(introduction.entries)||introduction.entries.length>1||
    !textSections.every(section=>(basis.sections[section]===0)===(sections[section]===null)))throw Error('J5_VERSION_CONTENT');
  const text=parseSavedPreview({siteId,introduction:{siteId,revision:basis.introduction,state:'ready',
    record:introduction.entries[0]??null},sections:textSections.map(section=>({siteId,section,
      revision:basis.sections[section],content:sections[section]??emptyTextContent(section)}))});
  if(!text||((basis.appearance===0)!==(raw.appearance===null)))throw Error('J5_VERSION_CONTENT');
  const appearance=raw.appearance===null?null:parsePersistedAppearance(raw.appearance);
  const methodPairs=parsePersistedMethodPairs(raw.methodPairs);
  if((!basis.methodPairs&&methodPairs.length)||!Array.isArray(raw.files)||(!basis.files&&raw.files.length))
    throw Error('J5_VERSION_CONTENT');
  const projectEntries=text.sections.find(item=>item.section==='projects')!.content as {entries:{id:string;methods:{zh:{id:string}[];en:{id:string}[]}}[]};
  const projects=new Map(projectEntries.entries.map(project=>[project.id,project]));
  if(methodPairs.some(pair=>!projects.get(pair.projectId)?.methods.zh.some(item=>item.id===pair.zhMethodId)||
    !projects.get(pair.projectId)?.methods.en.some(item=>item.id===pair.enMethodId)))throw Error('J5_VERSION_PAIRS');
  const slots=new Set<string>();
  const files=(raw.files as unknown[]).map(value=>{
    const row=exact(value,['slot','assetId','objectVersion','nativeVersion','size','sha256','kind','displayName']);
    const kind=slotKind(row.slot);
    const displayName=filename(row.displayName);
    if(!displayName||!kind||kind!==row.kind||slots.has(row.slot)||(kind==='image'&&!projects.has(row.slot.slice(8)))||
      !uuid(row.assetId)||!uuid(row.objectVersion)||!uuid(row.nativeVersion)||!revision(row.size)||row.size<1||
      row.size>assetLimit(kind)||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256))throw Error('J5_VERSION_FILE');
    slots.add(row.slot);
    return {slot:row.slot as string,assetId:row.assetId as string,objectVersion:row.objectVersion as string,
      nativeVersion:row.nativeVersion as string,size:row.size,sha256:row.sha256,kind,displayName};
  });
  return {basis,text,appearance,methodPairs,files};
}
