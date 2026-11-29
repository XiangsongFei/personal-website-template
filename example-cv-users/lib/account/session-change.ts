const channelName='ecv-workspace-session';
let documentId:string|undefined;
const sameDocumentListeners=new Set<()=>void>();

function currentDocumentId(){
  return documentId??=crypto.randomUUID();
}

export function announceAccountSessionChange(){
  for(const listener of sameDocumentListeners)listener();
  if(typeof BroadcastChannel==='undefined')return;
  try {
    const source=currentDocumentId();
    const signal=new BroadcastChannel(channelName);
    try {signal.postMessage({type:'changed',source});}
    finally {signal.close();}
  } catch { /* The account response remains authoritative when messaging is unavailable. */ }
}

export function watchAccountSession(onChange:()=>void,includeCurrentDocument=false){
  if(includeCurrentDocument)sameDocumentListeners.add(onChange);
  const stopLocal=()=>{sameDocumentListeners.delete(onChange);};
  if(typeof BroadcastChannel==='undefined')return stopLocal;
  try{
    const self=currentDocumentId();
    const signal=new BroadcastChannel(channelName);
    signal.onmessage=event=>{if(event.data?.type==='changed'&&event.data.source!==self)onChange();};
    return ()=>{signal.close();stopLocal();};
  }catch{return stopLocal;}
}
