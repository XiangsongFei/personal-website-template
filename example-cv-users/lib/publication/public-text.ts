export type PublicationPublicText=Record<'zh'|'en',{name:string;introduction:string}>;

export function readPublicationPublicText(input:unknown):PublicationPublicText|undefined {
  if(!input||typeof input!=='object'||Array.isArray(input))return;
  const raw=input as Partial<Record<'zh'|'en',unknown>>;
  function locale(value:unknown){
    if(!value||typeof value!=='object'||Array.isArray(value))return;
    const {name,introduction}=value as {name?:unknown;introduction?:unknown};
    if(typeof name!=='string'||name.length>100||name.includes('\0')||
      typeof introduction!=='string'||introduction.length>20_000||introduction.includes('\0'))return;
    return {name,introduction};
  }
  const zh=locale(raw.zh),en=locale(raw.en);
  if(zh&&en)return {zh,en};
}
