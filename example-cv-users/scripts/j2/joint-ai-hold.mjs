import assert from 'node:assert/strict';
import {aiPath,parseAiCommand,selectedAiInput} from '../../lib/ai/contract.ts';
import {aiFingerprint} from '../../lib/ai/fingerprint.ts';
import {serializeResponseRequest} from '../../lib/ai/provider.ts';
import {literal} from '../j1-a/sql.mjs';
import {j6aSceneId,j6CatalogFence} from '../j6/native-target.mjs';
import {bindJ7NativeAdmission,j7AdmissionWindow} from '../j7/native-admission.mjs';

export async function retainJ2RecoveryAI({run,installed,qualified,sql,take,record,signal,bind,send}){
  assert.match(run,/^j6-c-[a-f0-9]{16}$/);
  const {identity}=installed;
  const owner=qualified.owners[0];
  assert.equal(owner.slot,'alice');
  const original={requestId:j6aSceneId(run,'recovery/ai-hold'),mode:'refine',section:'introduction',
    source:'en',target:'en',binding:null,text:'I drafted a route map for a synthetic community project.'};
  const parsed=parseAiCommand(original);
  assert.ok(parsed);
  const fingerprint=await aiFingerprint(parsed);
  const providerBody=serializeResponseRequest('gpt-6.2-sol',selectedAiInput(parsed));
  const window=j7AdmissionWindow({run,identity},qualified,{recoverySource:true});
  const originalProof={siteId:owner.siteId,uid:owner.uid,sid:owner.sid,requestId:original.requestId};
  let requests=0;
  try{
    assert.equal(sql(window.verify),'t');
    sql(window.open);
    bind({admission:bindJ7NativeAdmission({run,qualification:qualified,take,signal,recoverySource:true,
      allowedOriginals:{alice:[original.requestId]},record:evidence=>record('recovery-ai-rpc',evidence)}),
      async provider(request){
        take({binding:1,mockProviderResponses:1});
        assert.equal(request.url,'https://users.ai-provider.example.invalid/v1/responses');
        assert.equal(request.method,'POST');
        assert.equal(request.headers.has('authorization')||request.headers.has('cookie'),false);
        assert.equal(await request.text(),providerBody,'J2_C2_AI_MOCK_ORIGINAL');
        assert.equal(++requests,1,'J2_C2_AI_REDISPATCH');
        return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
      }});
    record('recovery-ai-hold',{...originalProof,state:'dispatching'});
    const result=await send(aiPath,original);
    assert.deepEqual([result.status,(await result.json()).state],[503,'unknown'],'J2_C2_AI_HELD_RESPONSE');
    const receipt=await send(aiPath+'/receipt',{requestId:original.requestId,fingerprint});
    assert.deepEqual([receipt.status,await receipt.json()],[200,{requestId:original.requestId,state:'unknown'}]);
    const fence=j6CatalogFence({run,identity});
    take({keyReads:1});
    const persisted=JSON.parse(sql(`BEGIN READ ONLY;
      ${fence}
      SELECT json_build_object('siteId',site_id,'requestId',request_id,'state',state,'units',units)
        FROM site_private.s412_ai_receipts WHERE (site_id,request_id,uid,sid,fingerprint)=
        (${[owner.siteId,original.requestId,owner.uid,owner.sid,fingerprint].map(literal).join(',')});
      ROLLBACK;`));
    assert.deepEqual(persisted,{siteId:owner.siteId,requestId:original.requestId,state:'unknown',units:31500});
    assert.equal(requests,1);
    record('recovery-ai-hold',{...persisted,provenReserved:true,mockResponses:1,externalRequests:0});
    return persisted;
  }finally{
    bind(undefined);
    sql(window.close);
    assert.equal(sql(window.verify),'t','J2_C2_AI_WINDOW_RETIRED');
  }
}
