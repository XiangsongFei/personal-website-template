const channelName='ecv-workspace-file-references';
const eventName='ecv:workspace-file-references-changed';

export function announceFileReferenceChange(scope:string){
  window.dispatchEvent(new CustomEvent(eventName,{detail:scope}));
  if(typeof BroadcastChannel==='undefined')return;
  try{
    const channel=new BroadcastChannel(channelName);
    try{channel.postMessage(scope);}
    finally{channel.close();}
  }catch{/* The next server read still verifies the reference revision. */}
}

export function watchFileReferenceChanges(scope:string,onChange:()=>void){
  const local=(event:Event)=>{if((event as CustomEvent<unknown>).detail===scope)onChange();};
  window.addEventListener(eventName,local);
  let channel:BroadcastChannel|undefined;
  if(typeof BroadcastChannel!=='undefined'){
    try{
      channel=new BroadcastChannel(channelName);
      channel.onmessage=event=>{if(event.data===scope)onChange();};
    }catch{/* Keep the local listener where cross-tab messaging is unavailable. */}
  }
  return ()=>{
    window.removeEventListener(eventName,local);
    channel?.close();
  };
}
