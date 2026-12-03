export const pendingTextPrefix='ecv:pending-text:v1:';

export function pendingTextScopes(storage:Storage) {
  const scopes=new Set<string>();
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(!key?.startsWith(pendingTextPrefix))continue;
    const match=/^([a-f0-9]{64}):/.exec(key.slice(pendingTextPrefix.length));
    if(match)scopes.add(match[1]);
  }
  return scopes;
}

export function removePendingScope(storage:Storage,scope:string) {
  if(!/^[a-f0-9]{64}$/.test(scope))return;
  const scopePrefix=pendingTextPrefix+scope+':';
  for(let i=storage.length-1;i>=0;i--){
    const key=storage.key(i);
    if(key?.startsWith(scopePrefix))storage.removeItem(key);
  }
}
