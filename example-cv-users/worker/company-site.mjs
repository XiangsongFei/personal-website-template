import {DurableObject} from 'cloudflare:workers';
import {configuration,createCompanyEngine,publicOrigin,room} from '../lib/company/service.mjs';

// This object has no HTTP fetch surface. Only the authenticated Users worker
// sends private commands. The organisation (not the current user) is the key.
export class CompanySite extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.engine=createCompanyEngine(ctx.storage);
  }
  plan(org,epoch){
    return configuration(this.env).find(p=>p.org===org&&p.epoch===epoch&&room(org)===this.ctx.id.name);
  }
  async run(team,actor,cmd,epoch){
    const p=this.plan(team.org,epoch);
    if(!p)return {status:403};
    return this.engine.run(p,actor,team,cmd,publicOrigin(this.env));
  }
  async visit(org,epoch,publicationId,token){
    const p=this.plan(org,epoch);
    if(!p||!publicOrigin(this.env))return null;
    return this.engine.visit(p,publicationId,token);
  }
}
