import assert from 'node:assert/strict';
import {sha256} from '../j1-a/inputs.mjs';
import {createJ7ProviderAdmission} from './provider-admission.mjs';
import {buildJ7ProviderCandidate,j7InputCountBody} from './provider-candidate.mjs';

// Local Worker service binding only. No secret, request dispatcher or network client.
export function createJ7ProviderRehearsal({planSHA,record}){
  const {plan}=buildJ7ProviderCandidate();
  const admission=createJ7ProviderAdmission({planSHA,record});
  const {transport}=plan;
  const cases=new Map(plan.cases.map(row=>[row.generationBodySha256,row]));
  const completed=new Set();
  assert.equal(cases.size,plan.cases.length,'J7_REHEARSAL_DUPLICATE_BODY');
  assert.ok(admission.begin({kind:'modelLookup',method:'GET',url:transport.modelEndpoint})
    .finish({status:200,body:{id:plan.model}}),'J7_REHEARSAL_MODEL');

  function reject(status){return Response.json({code:'J7_REHEARSAL_REJECTED'},{status,headers:{'Cache-Control':'no-store'}});}
  return {
    async fetch(request){
      if(request.url!==transport.localTarget||request.method!=='POST'||request.headers.has('authorization')||
        request.headers.has('cookie')||request.headers.get('content-type')!=='application/json')return reject(403);
      const body=await request.text();
      const matched=cases.get(sha256(body));
      if(!matched)return reject(400);
      if(request.signal.aborted||admission.usage().frozen||completed.has(matched.id))return reject(409);
      const caseId=matched.id;
      // Constant fixture usage exercises the real accounting path and makes no model-usage claim.
      const count=512;
      assert.ok(admission.begin({kind:'inputCount',method:'POST',url:transport.countEndpoint,caseId,body:j7InputCountBody(body)})
        .finish({status:200,body:{input_tokens:count}}),'J7_REHEARSAL_COUNT');
      const dispatch=admission.begin({kind:'generation',method:'POST',url:transport.createEndpoint,caseId,body});
      const suggestion={suggestion:'',change_notes:[],facts_to_confirm:[matched.target==='zh'?'本机传输预演。':'Local transport rehearsal.']};
      const reply={status:'completed',model:plan.model,usage:{input_tokens:count,output_tokens:64},
        output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(suggestion)}]}]};
      assert.ok(dispatch.finish({status:200,body:reply}),'J7_REHEARSAL_GENERATION');
      completed.add(caseId);
      return Response.json(reply,{headers:{'Cache-Control':'no-store'}});
    },
    freeze:admission.freeze,
    usage:()=>({...admission.usage(),synthetic:true,externalCalls:0}),
  };
}
