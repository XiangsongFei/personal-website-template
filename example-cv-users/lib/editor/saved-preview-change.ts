const channelName='ecv-workspace-saved-preview';
const events={
  text:'ecv:workspace-text-saved',
  files:'ecv:workspace-file-references-changed',
  restore:'ecv:workspace-draft-restored',
} as const;

export function announceSavedPreviewChange(scope:string,kind:keyof typeof events){
  window.dispatchEvent(new CustomEvent(events[kind],{detail:scope}));
  if(typeof BroadcastChannel==='undefined')return;
  try{
    const channel=new BroadcastChannel(channelName);
    try{channel.postMessage({scope,kind});}
    finally{channel.close();}
  }catch{/* The next server read still verifies the current draft. */}
}

export function watchSavedPreviewChanges(scope:string,includeFiles:boolean,onChange:(kind:keyof typeof events)=>void){
  const local=(event:Event)=>{
    if((event as CustomEvent<unknown>).detail===scope)
      onChange(event.type===events.text?'text':event.type===events.files?'files':'restore');
  };
  window.addEventListener(events.restore,local);
  window.addEventListener(events.text,local);
  if(includeFiles)window.addEventListener(events.files,local);
  let channel:BroadcastChannel|undefined;
  if(typeof BroadcastChannel!=='undefined'){
    try{
      channel=new BroadcastChannel(channelName);
      channel.onmessage=({data})=>{
        if(data?.scope===scope&&(data.kind==='restore'||data.kind==='text'||(includeFiles&&data.kind==='files')))onChange(data.kind);
      };
    }catch{/* Keep the local listener where cross-tab messaging is unavailable. */}
  }
  return ()=>{
    window.removeEventListener(events.restore,local);
    window.removeEventListener(events.text,local);
    if(includeFiles)window.removeEventListener(events.files,local);
    channel?.close();
  };
}
