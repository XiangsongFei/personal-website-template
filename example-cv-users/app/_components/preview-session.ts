const channelName='ecv-workspace-session';
let documentId:string|undefined;

function previewDocumentId(){
  return documentId??=crypto.randomUUID();
}

export function announcePreviewSessionChange(){
  if(typeof BroadcastChannel==='undefined')return;
  const signal=new BroadcastChannel(channelName);
  signal.postMessage({type:'changed',source:previewDocumentId()});
  signal.close();
}

export function watchPreviewSession(onChange:()=>void){
  if(typeof BroadcastChannel==='undefined')return;
  const self=previewDocumentId();
  const signal=new BroadcastChannel(channelName);
  signal.onmessage=event=>{if(event.data?.type==='changed'&&event.data.source!==self)onChange();};
  return ()=>signal.close();
}
