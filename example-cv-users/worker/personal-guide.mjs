import {routeName} from '../lib/ai/purpose-routes.mjs';
import {DurableObject} from 'cloudflare:workers';
import {personalPlan,guideRoom,guideRun} from '../lib/matching/guidance-server.mjs';

export class PersonalGuideMeter extends DurableObject {
  async guide(actor,ticket,cmd,rows){
    const p=personalPlan(this.env,actor);
    if(!p||p.ticket!==ticket||this.ctx.id.name!==guideRoom(actor))return {status:403};
    const keyName=routeName(this.env,'seeker',ticket);
    if(!keyName)return {status:403};
    return guideRun(this.ctx.storage,p,cmd,rows,(body,id)=>fetch('https://api.openai.com/v1/responses',{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),body,
      headers:{'Content-Type':'application/json','X-Client-Request-Id':id,Authorization:'Bearer '+this.env[keyName]},
    }));
  }
}
