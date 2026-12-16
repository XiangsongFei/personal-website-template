// Synthetic records only. No database or browser session is required.
import {createHash,randomUUID as id} from 'node:crypto';
import {textSections,emptyTextContent,textCommand,textCommandDigest,wireRecordScopes} from '../../lib/editor/resume-text.ts';
import {prepareIntroduction} from '../../lib/editor/introduction-dto.ts';
import {mapPrivateWorkspace} from '../../ops/phase1/private-workspace.mjs';

const sha = s=>createHash('sha256').update(s).digest('hex');
const publication = {state:'unpublished',snapshot_id:null,publication_revision:0};
const intro = 'introduction';

export async function fixture(){
  const siteId=id(),ownerId=id(),cutId=id();
  const site={id:siteId,owner_auth_user_id:ownerId,draft_revision:0};
  const input={kind:'synthetic',cutId,site,
    section_state:{site_id:siteId,section_key:intro,revision:0},
    site_members:[{site_id:siteId,auth_user_id:ownerId,role:'owner',state:'active'}],
    site_locales:['zh','en'].map(locale=>({site_id:siteId,locale})),
    site_publication:{site_id:siteId,...publication},
    site_domains:[],owner_release_addresses:[],site_settings:[],draft_revisions:[],operation_requests:[],
    site_audit_events:[],text_publication_audit:[],resume_text_revisions:[],resume_text_receipts:[],resume_text_record_ids:[]};
  const observed={kind:'synthetic',cutId,ownerId,siteId,closed:{
    watermarkEverActivated:true,businessEnabled:false,proofVerifierReady:false,publicationEnabled:false,publicReadEnabled:false,textEnabled:false,
    outboxEnabled:false,credentialWatermark:'1797389411123456',scopeRows:0,backendConnections:0,loginRoles:0,activeGrants:0},
    heads:[intro,...textSections].map(section=>({siteId,section,revision:0,content:null})),operations:[]};
  const current=section=>observed.heads.find(h=>h.section===section);
  async function saveIntro(translations){
    const initial=!input.operation_requests.length;
    const requestId=id(),operationId=id(),actorSid=id(),basis=initial?null:site.draft_revision;
    const operation=initial?'create_site':'save_text_draft';
    const prev=current(intro).content?.entries[0]??null;
    const attempt=prepareIntroduction({siteId,state:'ready',record:prev,revision:site.draft_revision},translations,requestId);
    const content=attempt.body.command.payload;
    const changed=!initial&&JSON.stringify(prev)!==JSON.stringify(content.entries[0]);
    if(changed)site.draft_revision++;
    const revision=site.draft_revision;
    input.section_state.revision=revision;
    const digest=initial?sha('ecv.private_workspace.v1'):await attempt.digest;
    const row={site_id:siteId,actor_auth_user_id:ownerId};
    input.operation_requests.push({...row,id:operationId,operation,actor_session_id:actorSid,request_id:requestId,
      state:'succeeded',result_schema_version:1,basis_draft_revision:basis,payload_digest:digest,
      digest_encoding:initial?'ecv-create-site-lines-v1':'js-json-stringify-v1',
      canonical_request:initial?null:JSON.stringify({operation,...attempt.body.command}),
      result:{site_id:siteId,request_id:requestId,schema_version:1,publication:{...publication},
        ...initial?{persisted:true}:{draft_revision:revision,changed}}});
    if(initial||changed){
      // The first digest is over observed PG text bytes, never reserialized by the mapper.
      const text=initial?JSON.stringify(content,null,1):JSON.stringify(content);
      input.draft_revisions.push({...row,operation_id:operationId,site_revision:revision,section_revision:revision,
        previous_revision:basis,section_key:intro,schema_version:1,payload:structuredClone(content),digest:sha(text),
        digest_encoding:initial?'pg-jsonb-text-v1':'js-json-stringify-v1',...initial?{payload_text:text}:{}});
      const event={...row,operation_id:operationId,action:operation};
      if(initial)input.site_audit_events.push({...event,section:intro,result:'succeeded'});
      else input.text_publication_audit.push({...event,actor_session_id:actorSid,draft_revision:revision,publication_revision:0});
    }
    Object.assign(current(intro),{revision,content:structuredClone(content)});
    observed.operations.push({section:intro,operation,actorSid,requestId,state:'succeeded',basisRevision:basis,revision,digest});
  }
  async function save(section,content){
    const basis=current(section).revision,revision=basis+1,requestId=id(),actorSid=id();
    const command=textCommand({siteId,section,requestId,expectedRevision:basis,content});
    const digest=await textCommandDigest(command);
    const row={site_id:siteId,actor_uid:ownerId,section,request_id:requestId,revision};
    input.resume_text_revisions.push({...row,content:structuredClone(content)});
    input.resume_text_receipts.push({...row,basis_revision:basis,actor_sid:actorSid,digest});
    for(const {id,scope} of wireRecordScopes(section,content)){
      if(!input.resume_text_record_ids.some(r=>r.record_id===id))
        input.resume_text_record_ids.push({site_id:siteId,record_id:id,section,record_scope:scope});
    }
    Object.assign(current(section),{content,revision});
    observed.operations.push({section,operation:'save_resume_text',actorSid,requestId,state:'saved',basisRevision:basis,revision,digest});
  }
  await saveIntro({zh:'请填写个人介绍。',en:'Add your introduction.'});
  return {input,observed,current,saveIntro,save,run:()=>mapPrivateWorkspace(input,observed)};
}

export async function edited(){
  const f=await fixture();
  const text={zh:'合成中文示例',en:'Synthetic English text'};
  await f.saveIntro(text);
  await f.saveIntro(text);
  const profile=emptyTextContent('profile');
  profile.translations.zh.name='合成名字';
  profile.translations.en.name='Sample Name';
  await f.save('profile',profile);
  const entries=[0,1].map(position=>({position,id:id(),translations:{zh:{title:'技能',items:'写作'},en:{title:'Skills',items:'Writing'}}}));
  await f.save('skills',{entries});
  await f.save('skills',{entries:[{...entries[1],position:0}]});
  return f;
}
