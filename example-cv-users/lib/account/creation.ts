// Only carry the fixed Classic intent and an explicit UI language.
// No site identifier, example text, return URL or appearance writes.
export function creationQuery(search:string) {
  const q=new URLSearchParams(search);
  const lang=q.get('lang');
  const classic=q.getAll('create').length===1 && q.get('create')==='classic';
  const result=new URLSearchParams();
  if(classic)result.set('create','classic');
  if(q.getAll('lang').length===1&&(lang==='zh'||lang==='en'))result.set('lang',lang);
  return result;
}

export function continueAt(path:string,search:string){
  const query=creationQuery(search).toString();
  return query?path+(path.includes('?')?'&':'?')+query:path;
}
