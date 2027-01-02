import {refinementAction,refinementPlan} from '../lib/company/refinement.mjs';
import {translationAction,translationPlan} from '../lib/company/translation.mjs';
import {storageExhibition,textOnly,published} from '../lib/company/exhibit.mjs';
import {virtualPlan,virtualSiteRoom,virtualAddressRoom,virtualLive} from '../lib/company/virtual.mjs';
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
    const p=virtualPlan(this.env);
    if(p&&org===p.org&&epoch===p.epoch&&this.ctx.id.name===virtualSiteRoom(p))return p;
    return configuration(this.env).find(p=>p.org===org&&p.epoch===epoch&&room(org)===this.ctx.id.name);
  }
  async exhibitText(id){
    const p=storageExhibition(this.env)
    return p&&p.publicationId===id&&this.ctx.id.name===virtualSiteRoom(p)?textOnly(this.ctx.storage,p):null
  }
  async run(team,actor,cmd,epoch){
    const p=this.plan(team.org,epoch);
    if(!p||p.virtual&&!await virtualLive(this.env,p))return {status:403};
    const scoped=p.virtual&&(this.env.ECV_VIRTUAL_STORAGE_STAGE!==undefined||this.env.ECV_VIRTUAL_EXHIBIT!==undefined);
    if(scoped&&cmd.action==='publish')return {status:409};
    if(refinementAction(cmd.action))return this.engine.refine(this.env,p,actor,team,cmd);
    if(translationAction(cmd.action))return this.engine.translate(this.env,p,actor,team,cmd);
    const result=this.engine.run(p,actor,team,cmd,publicOrigin(this.env,!!p.virtual));
    if(result.body?.draft&&result.body.allowed){
      const copy=refinementPlan(this.env,p,actor);
      if(copy)result.body.refinement={mode:'provider',epoch:copy.epoch,sampleOnly:true,...this.engine.refinementUsage(copy)};
      const gate=translationPlan(this.env,p,actor);
      if(gate)result.body.translation={mode:gate.mode,epoch:gate.epoch,
        ...(gate.mode==='provider'&&this.env.ECV_AI_PURPOSE_ROUTES!==undefined?{sampleOnly:true}:{})};
    }
    if(scoped&&result.status===200&&result.body?.draft){
      result.body.ready=false;
      const pin=storageExhibition(this.env);
      if(pin&&pin.approval===p.approval&&pin.epoch===epoch&&textOnly(this.ctx.storage,pin)){
        result.body.textExhibit=true;
      }
    }
    return result;
  }
  async visit(org,epoch,publicationId,token,tier){
    const p=this.plan(org,epoch);
    // An older HTTP worker can still select the short-lease visitor entry.
    // Respect the storage-side stop even there. Keep withdrawal RPCs available.
    if(p?.virtual&&this.env.ECV_VIRTUAL_EXHIBIT!==undefined){
      const pin=storageExhibition(this.env)
      if(!pin||pin.publicationId!==publicationId||token||
         !textOnly(this.ctx.storage,pin))return null;
    }
    if(!p||p.virtual&&!await virtualLive(this.env,p)||!publicOrigin(this.env,!!p.virtual))return null;
    return this.engine.visit(p,publicationId,token,tier);
  }
}

// Separate class and namespace. No public handler or remote administrative action.
import {addressRoom,addressStore,currentGate}from'../lib/company/address.mjs'
export class CompanyAddress extends DurableObject{
 constructor(ctx,env){
  super(ctx,env)
  this.record=addressStore(ctx.storage)
 }
 async exhibitCurrent(id){
  const p=storageExhibition(this.env)
  return !!p&&p.publicationId===id&&this.ctx.id.name===virtualAddressRoom(p)&&published(this.ctx.storage,p)
 }
 async directory({org,slug,epoch},cmd){
  const p=virtualPlan(this.env)
  if(p&&org===p.org&&p.slug===slug&&p.epoch===epoch&&this.ctx.id.name===virtualAddressRoom(p)){
   if(!await virtualLive(this.env,p))return null
   return this.record({...p,active:true,jobs:[]},cmd)
  }
  const gate=currentGate(this.env,org,slug,epoch,Date.now())
  if(!gate||this.ctx.id.name!==addressRoom(slug))return null
  return this.record(gate,cmd)
 }
}
