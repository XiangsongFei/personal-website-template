// WebKit can dispatch beforeunload before the first passive effect is run.
// Track the document, not the account. No navigation, permission or writes here.
let leaving=false;
const resumes=new Set<()=>void>();
function resume(){
  if(!leaving)return;
  leaving=false;
  for(const notify of [...resumes])notify();
}
if(typeof window!=='undefined'&&
    (location.pathname==='/dashboard/enterprise'||
     /^\/dashboard\/?$/.test(location.pathname)&&document.querySelector('.enterprise-shell'))){
  window.addEventListener('beforeunload',event=>{
    leaving=true;
    queueMicrotask(()=>{if(event.defaultPrevented||event.returnValue)resume();});
  });
  for(const event of ['pageshow','pointerdown','keydown','focus'])window.addEventListener(event,resume);
}

// The first read only. Returning from a cancelled navigation must still
// start the original read, but a component from a past account may not.
export function initialWorkspaceRead(start:()=>void){
  if(!leaving||!document.querySelector('.enterprise-shell')){
    start();
    return ()=>resumes.delete(start);
  }
  const once=()=>{resumes.delete(once);start();};
  resumes.add(once);
  return ()=>resumes.delete(once);
}
