// Only an opaque navigation handle is retained in this tab. The server
// independently scopes each load by actor, org, task, language and draft.
const jobTasks=['JD_GENERATE','JD_OPTIMIZE','REQUIREMENTS_EXTRACT'];
const handle=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u;
export function rememberDraft(store,pointer,language,task,id){
 if(!jobTasks.includes(task)||!handle.test(id))throw Error('DRAFT_HANDLE');
 store.setItem(pointer+':v2:'+language,task+':'+id);
}
export function resumeDraft(store,pointer,language,current){
 const saved=store.getItem(pointer+':v2:'+language);
 if(saved===null){
  // v1 retained only the UUID. Do not guess a task or scan other languages.
  const legacy=store.getItem(pointer);
  return legacy&&handle.test(legacy)&&jobTasks.includes(current)?{task:current,id:legacy}:null;
 }
 const parts=saved.split(':');
 return parts.length===2&&jobTasks.includes(parts[0])&&handle.test(parts[1])?{task:parts[0],id:parts[1]}:null;
}
