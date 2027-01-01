// Disposable RPC-only target. No storage, production binding, account or permission.
import {WorkerEntrypoint} from 'cloudflare:workers';
const respond=(env,role,challenge)=>{
 if(typeof challenge!=='string'||!/^[0-9a-f-]{36}$/.test(challenge))throw Error('INVALID_CHALLENGE');
 return {protocol:'exhibit-probe-v1',role,challenge,version:env.LAB_VERSION.id};
};
export class Commissioning extends WorkerEntrypoint{
 inspect(x){return respond(this.env,'Commissioning',x)}
}
export class Recovery extends WorkerEntrypoint{
 run(x){return respond(this.env,'Recovery',x)}
}
export class Withdrawal extends WorkerEntrypoint{
 stop(x){return respond(this.env,'Withdrawal',x)}
}
export class MediaWindow extends WorkerEntrypoint{
 run(x){return respond(this.env,'MediaWindow',x)}
}
export class MediaOwner extends WorkerEntrypoint{
 run(x){return respond(this.env,'MediaOwner',x)}
}
export default {fetch(){return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})}};
