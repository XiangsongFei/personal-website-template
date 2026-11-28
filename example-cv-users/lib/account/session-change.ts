const channelName='ecv-workspace-session';
let documentId:string|undefined;

function currentDocumentId(){
  return documentId??=crypto.randomUUID();
}

export function announceAccountSessionChange(){
  if(typeof BroadcastChannel==='undefined')return;
  try {
    const source=currentDocumentId();
    const signal=new BroadcastChannel(channelName);
    try {signal.postMessage({type:'changed',source});}
    finally {signal.close();}
  } catch { /* The account response remains authoritative when messaging is unavailable. */ }
}

export function watchAccountSession(onChange:()=>void){
  if(typeof BroadcastChannel==='undefined')return;
  const self=currentDocumentId();
  const signal=new BroadcastChannel(channelName);
  signal.onmessage=event=>{if(event.data?.type==='changed'&&event.data.source!==self)onChange();};
  return ()=>signal.close();
}
