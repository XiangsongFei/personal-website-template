import type {HeifWorkerResult} from './local-heif.worker.ts';

let decoding=false;

export function decodeLocalHeif(file:Blob,edge:768|3072,signal:AbortSignal){
  return new Promise<HeifWorkerResult>(resolve=>{
    if(decoding||signal.aborted||typeof WebAssembly==='undefined'){resolve('unavailable');return;}
    let worker:Worker;
    try{worker=new Worker(new URL('./local-heif.worker.ts',import.meta.url),{type:'module'});}
    catch{resolve('unavailable');return;}
    decoding=true;
    const stop=()=>finish('unavailable');
    let timer=window.setTimeout(stop,45_000);
    let started=false;
    let finished=false;
    function finish(value:HeifWorkerResult){
      if(finished)return;
      finished=true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort',stop);
      worker.terminate();
      decoding=false;
      resolve(value);
    }
    signal.addEventListener('abort',stop,{once:true});
    worker.onmessage=event=>{
      if(event.data==='decoding'){
        if(started)return;
        started=true;
        window.clearTimeout(timer);
        timer=window.setTimeout(stop,15_000);
      }else finish(event.data);
    };
    worker.onerror=stop;
    worker.onmessageerror=stop;
    try{worker.postMessage({file,edge});}catch{stop();}
  });
}
