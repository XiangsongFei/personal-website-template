import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID as id} from 'node:crypto';
import {createCompanyEngine,companyApi} from '../../lib/company/service.mjs';
import {translationAction,translationPlan} from '../../lib/company/translation.mjs';
import {digestText} from '../../lib/company/translation-fields.ts';
import {emptyCompany,newItem} from '../../lib/company/model.ts';

export function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const storage={sql:{exec:(q,...args)=>({toArray:()=>db.prepare(q).all(...args)})},
    transactionSync(fn){db.exec('BEGIN');try{const out=fn();db.exec('COMMIT');return out;}
      catch(error){db.exec('ROLLBACK');throw error;}}};
  const rows=()=>db.prepare('SELECT * FROM company_translations').all();
  const actor=id(),org=id(),until=Date.now()+3600000;
  const plan={org,epoch:1,slug:'sample-site',validUntil:until};
  const team={org,state:'approved',role:'owner',expires:new Date(until).toISOString()};
  const config={org,actor,epoch:1,mode:'synthetic',cap:16,model:'gpt-6.2-sol',until};
  const draft=emptyCompany();
  draft.items.push(newItem('product'),newItem('case'));
  let engine=createCompanyEngine(storage);
  const calls=[];
  const adapter={reply:input=>input.target==='en'?'Garden study':'花园研究'};
  const env={ECV_COMPANY_MODE:'editor-v1',ECV_COMPANY_SITES:JSON.stringify([plan]),
    ECV_COMPANY_TRANSLATION:JSON.stringify(config),
    ECV_COMPANY_TRANSLATION_FIXTURE:{async fetch(url,options){
      assert.equal(url,'https://fixture.invalid/translate');
      assert.equal(options.headers,undefined);
      const body=JSON.parse(options.body),input=JSON.parse(body.input);
      calls.push(input);
      const suggestion=await adapter.reply(input);
      return Response.json({status:'completed',model:config.model,usage:{input_tokens:42,output_tokens:12},
        output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({suggestion,change_notes:[],facts_to_confirm:[]})}]}]});
    }},
    ECV_COMPANY_STORE:{getByName:()=>({run(scope,who,cmd,epoch){
      assert.equal(epoch,plan.epoch);
      if(translationAction(cmd.action))return engine.translate(env,plan,who,scope,cmd);
      const out=engine.run(plan,who,scope,cmd,'');
      const gate=translationPlan(env,plan,who);
      if(out.body?.allowed&&gate)out.body.translation={mode:gate.mode,epoch:gate.epoch};
      return out;
    }})}};
  const command=(action,extra={})=>({op:'companySite',org,action,request:id(),expected:1,...extra});
  const send=(cmd,who=actor)=>companyApi(env,who,cmd,async()=>[{...team}]);
  const save=()=>send(command('save',{draft}));
  assert.equal(engine.run(plan,actor,team,command('save',{draft,expected:0}),'').status,200);
  async function suggest(extra={}){
    return command('suggestTranslation',{translationMode:'synthetic',epoch:1,item:null,field:'introduction',source:'zh',target:'en',text:'花园研究',
      sourceDigest:await digestText(''),targetDigest:await digestText(''),...extra});
  }
  return {org,actor,env,config,team,plan,calls,draft,adapter,command,suggest,save,send,rows,
    restart(){engine=createCompanyEngine(storage);}};
}
