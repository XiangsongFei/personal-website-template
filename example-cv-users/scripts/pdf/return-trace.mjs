// Explicit opt-in for a disposable Playwright context. No text, account IDs,
// URLs, cookies, persistent storage or network requests enter this trace.
export function installPrintReturnTrace() {
 if (window.__ecvReturnTrace) return;
 const events=[];
 Object.defineProperty(window,'__ecvReturnTrace',{value:events});
 function observe(event) {
  const location=window.location.pathname;
  const page=location==='/dashboard/files'?'files':location==='/dashboard/editor'?'editor':
    document.querySelector('.paper')?'paper':'other';
  const body=document.body;
  const style=body?getComputedStyle(body):undefined;
  const shown=!!body&&body.childElementCount>0&&style.display!=='none'&&
    style.visibility==='visible'&&body.getBoundingClientRect().height>0;
  events.push({event,page,shown,hidden:document.hidden,at:Math.round(performance.now()),
   hasLibrary:!!document.querySelector('.private-assets-workspace'),
   hasPreview:!!document.querySelector('.site-preview-revisions')});
  if(events.length>48)events.shift();
 }
 for(const type of ['pagehide','pageshow','beforeprint','afterprint','focus','blur','popstate','load']){
  window.addEventListener(type,()=>observe(type));
 }
 document.addEventListener('visibilitychange',()=>observe('visibility'));
 window.addEventListener('pageshow',()=>requestAnimationFrame(()=>observe('paint')));
}
