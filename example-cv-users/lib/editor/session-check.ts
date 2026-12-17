import {workspaceScopeHeader} from './introduction-dto.ts';

// HEAD can use the normal Dashboard session refresh. It contains no edit
// command. The subsequent request must still pass the server's own checks.
type Check='confirmed'|'changed'|'unavailable';
const pending=new Map<string,Promise<Check>>();
export function checkProductSession(scope:string):Promise<Check>{
  if(!/^[a-f0-9]{64}$/.test(scope))return Promise.resolve('changed');
  const running=pending.get(scope);
  if(running)return running;
  async function verify():Promise<Check>{
    try{
      const response=await fetch('/dashboard/editor',{
        method:'HEAD',credentials:'same-origin',redirect:'error',cache:'no-store',
        headers:{[workspaceScopeHeader]:scope,'X-Product-Text-Check':'1'},
        signal:AbortSignal.timeout(12000),
      });
      if([401,403,409].includes(response.status))return 'changed';
      if(response.status!==200||response.headers.get('X-Product-Text-Check')!=='confirmed')return 'unavailable';
      return response.headers.get(workspaceScopeHeader)===scope?'confirmed':'changed';
    }catch{return 'unavailable';}
  }
  const result=verify().finally(()=>pending.delete(scope));
  pending.set(scope,result);
  return result;
}
