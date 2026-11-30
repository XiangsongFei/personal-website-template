export const historyPath = '/api/sites/history';
export const sections = ['profile','introduction','education','experience','projects','skills','awards','contact','links','site-text','files','publication'] as const;
export type Section = typeof sections[number];
export const actions = ['save','upload','assign','remove','create-version','restore','publish','unpublish','update-publication','republish','create-share','revoke-share'] as const;
export type Action = typeof actions[number];

export type Activity = {id:string;at:string;action:Action;section:Section;versionId?:string;revision?:number;slot?:string};
export type Version = {id:string;at:string;kind:'revision'|'named'|'published';section:Section;number:number;name?:string;note?:string};
export type Field = {key:string;locale?:'zh'|'en';value:string};
export type Item = {id:string;fields:Field[]};
export type FileReference = {slot:string;name:string;version:string};
export type Content = {fields:Field[];groups:{key:string;items:Item[]}[];files:FileReference[]};
export type VersionDetail = {version:Version;content:Content;current:Content|null};
export type HistoryPage<T> = {items:T[];next:string|null};

export type Change = {
  kind:'added'|'changed'|'removed'|'moved'|'file';
  group?:string;
  item?:string;
  entryTitle?:Field[];
  field?:string;
  locale?:'zh'|'en';
  before?:string;
  after?:string;
};

const fieldId=(field:Field)=>JSON.stringify([field.key,field.locale??null]);

function changesToFields(before:Field[],after:Field[],context:Pick<Change,'group'|'item'|'entryTitle'>):Change[]{
  const old=new Map(before.map(field=>[fieldId(field),field]));
  const present=new Map(after.map(field=>[fieldId(field),field]));
  const changes:Change[]=[];
  for(const key of new Set([...old.keys(),...present.keys()])){
    const left=old.get(key),right=present.get(key),field=left??right!;
    if(left?.value===right?.value)continue;
    changes.push({...context,field:field.key,locale:field.locale,kind:left?right?'changed':'removed':'added',
      before:left?.value,after:right?.value});
  }
  return changes;
}

export function compareHistory(before:Content,after:Content):Change[]{
  const changes=changesToFields(before.fields,after.fields,{});
  const oldGroups=new Map(before.groups.map(group=>[group.key,group.items]));
  const newGroups=new Map(after.groups.map(group=>[group.key,group.items]));
  for(const group of new Set([...oldGroups.keys(),...newGroups.keys()])){
    const left=oldGroups.get(group)??[],right=newGroups.get(group)??[];
    const old=new Map(left.map(item=>[item.id,item]));
    const present=new Map(right.map(item=>[item.id,item]));
    const priorOrder=left.filter(item=>present.has(item.id)).map(item=>item.id);
    const nextOrder=right.filter(item=>old.has(item.id)).map(item=>item.id);
    const title=(item:Item)=>item.fields.filter(field=>['title','name','organization','method'].includes(field.key)&&field.value.trim()).slice(0,6);
    const newPositions=new Map(nextOrder.map((id,index)=>[id,index]));
    priorOrder.forEach((id,index)=>{
      const next=newPositions.get(id)!;
      if(next!==index)changes.push({kind:'moved',group,item:id,entryTitle:title(present.get(id)!),before:String(index+1),after:String(next+1)});
    });
    for(const id of new Set([...old.keys(),...present.keys()])){
      const a=old.get(id),b=present.get(id);
      if((!a||!b)&&!(a??b)?.fields.length)changes.push({kind:a?'removed':'added',group,item:id});
      changes.push(...changesToFields(a?.fields??[],b?.fields??[],{group,item:id,entryTitle:title((b??a)!)}));
    }
  }
  const oldFiles=new Map(before.files.map(file=>[file.slot,file]));
  const newFiles=new Map(after.files.map(file=>[file.slot,file]));
  for(const slot of new Set([...oldFiles.keys(),...newFiles.keys()])){
    const left=oldFiles.get(slot),right=newFiles.get(slot);
    if(left?.version===right?.version&&left?.name===right?.name)continue;
    const format=(file?:FileReference)=>file&&file.name+' · '+file.version;
    changes.push({kind:'file',field:slot,before:format(left),after:format(right)});
  }
  return changes;
}
