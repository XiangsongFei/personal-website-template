import type {AiFailure} from './contract.ts';

type InlineSuggestion={text:string;notes?:string[]};
export type InlineOutcome=InlineSuggestion|{state:AiFailure};
export const pausesInline=(state:AiFailure|undefined)=>
  state==='quota'||state==='denied'||state==='closed'||state==='workspace-changed';

const minCooldownMs=5_000,maxCooldownMs=20_000;
export function createInlineRequests(now=Date.now){
  let active:{controller:AbortController;done:Promise<void>}|undefined;
  let waiting:symbol|undefined;
  let blocked:AiFailure|undefined;
  let retryAfter=0,cooldown=minCooldownMs;
  const cache=new Map<string,InlineSuggestion>();
  return {
    get(key:string){return cache.get(key);},
    async run(key:string|undefined,isCurrent:()=>boolean,request:(signal:AbortSignal)=>Promise<InlineOutcome>):Promise<InlineOutcome>{
      const slot=Symbol();
      waiting=slot;
      while(active&&waiting===slot)await active.done;
      if(waiting!==slot||!isCurrent())return {text:''};
      waiting=undefined;
      if(blocked)return {state:blocked};
      const cached=key?cache.get(key):undefined;
      if(cached)return cached;
      if(now()<retryAfter)return {state:'rate-limited'};
      const controller=new AbortController();
      let finish!:()=>void;
      const done=new Promise<void>(resolve=>{finish=resolve;});
      active={controller,done};
      try{
        const result=await request(controller.signal);
        if(controller.signal.aborted)return {text:''};
        if('state' in result&&pausesInline(result.state))blocked=result.state;
        if('state' in result&&result.state==='rate-limited'){
          retryAfter=now()+cooldown;
          cooldown=Math.min(maxCooldownMs,cooldown*2);
        }else if('text' in result){retryAfter=0;cooldown=minCooldownMs;}
        if(key&&'text' in result&&result.text){
          if(cache.size===24)cache.delete(cache.keys().next().value!);
          cache.set(key,result);
        }
        return result;
      }catch{return {state:'unavailable'};}
      finally{active=undefined;finish();}
    },
    clear(){waiting=undefined;blocked=undefined;retryAfter=0;cooldown=minCooldownMs;active?.controller.abort();cache.clear();},
  };
}
