import assert from 'node:assert/strict';
import {uuid} from '../../lib/business/protocol.mjs';
import {isTextSection} from '../../lib/editor/resume-text.ts';
import {literal} from '../j1-a/sql.mjs';
import {assertSocketIdentity,unixRpc} from '../j1-a/target.mjs';
import {j5NativeTarget,j5SceneId} from '../j5/native-target.mjs';

const intro='https://users.draft.example.invalid';
const text='https://users.resume.example.invalid';
const routes={
  get_my_site:[intro,text],
  read_introduction:[intro],
  read_resume_text:[text],
  read_resume_text_operation:[text],
  save_resume_text:[text],
};
export const j7EditorSignatures=Object.freeze([
  'site_api.get_my_site()','site_api.read_introduction(uuid)','site_api.read_resume_text(uuid,text)',
  'site_api.read_resume_text_operation(uuid,text,uuid,text,bigint)','site_api.save_resume_text(jsonb,text)',
]);

function projectContent(slot,project){
  const common={subtitle:'',period:'',description:'',href:''};
  return {entries:[{id:project,position:0,translations:{
    zh:{...common,title:slot==='alice'?'初始项目':''},en:{...common,title:slot==='bob'?'Original project':''}},
  methods:{zh:[],en:[]}}]};
}

export function seedJ7Editors({run,owners,fence,sql}){
  assert.match(run,/^j7-[a-f0-9]{16}$/);
  const projects=Object.fromEntries(owners.map(({slot})=>[slot,j5SceneId(run,'editor/project/'+slot)]));
  const values=owners.map(({siteId,uid,slot})=>{
    assert.ok([siteId,uid].every(uuid));
    const content=JSON.stringify(projectContent(slot,projects[slot]));
    return [literal(siteId),"'projects'","1",literal(content)+'::jsonb',literal(uid),literal(j5SceneId(run,'editor/fixture/'+slot))];
  }).map(row=>'('+row.join(',')+')').join(',');
  const records=owners.map(({slot,siteId})=>'('+[literal(projects[slot]),literal(siteId),"'projects'","'row'"].join(',')+')').join(',');
  sql(`BEGIN;
    ${fence}
    DO $fixture$ BEGIN
      IF EXISTS(SELECT FROM site_private.resume_text_runtime WHERE enabled)
        OR EXISTS(SELECT FROM site_private.resume_text_revisions WHERE section='projects')
      THEN RAISE insufficient_privilege; END IF;
    END $fixture$;
    INSERT INTO site_private.resume_text_revisions(site_id,section,revision,content,actor_uid,request_id) VALUES ${values};
    INSERT INTO site_private.resume_text_record_ids(record_id,site_id,section,record_scope) VALUES ${records};
    COMMIT;`);
  return projects;
}

export function bindJ7NativeEditor({run,qualification,take,record,signal,expectedSaves}){
  assert.match(run,/^j7-[a-f0-9]{16}$/);
  const {owners,ownerTokens,socketPath}=qualification;
  assert.equal(socketPath,j5NativeTarget(run).restSocket);
  const socket=assertSocketIdentity(socketPath);
  const originals=new Map();
  const deny=()=>Response.json({code:'42501'},{status:403});
  return {
    originals,
    async fetch(request){
      const bearer=request.headers.get('authorization')?.match(/^Bearer ([\w.-]+)$/)?.[1];
      const owner=owners[ownerTokens.indexOf(bearer)];
      const url=new URL(request.url);
      const name=url.pathname.match(/^\/rpc\/([a-z_]+)$/)?.[1];
      if(!owner||!Object.hasOwn(routes,name)||!routes[name].includes(url.origin)||url.search||
        request.method!=='POST'||request.headers.has('cookie')||request.headers.get('content-type')!=='application/json')return deny();
      const args=await request.json();
      if(args.target!==undefined&&args.target!==owner.siteId)return deny();
      if(args.section_key!==undefined&&!isTextSection(args.section_key))return deny();
      let original;
      if(name==='save_resume_text'){
        const {input}=args;
        if(input?.siteId!==owner.siteId||input?.section!=='projects'||input.expectedRevision!==1||
          !uuid(input?.requestId)||originals.has(owner.slot)||expectedSaves&&expectedSaves[owner.slot]!==input.requestId)return deny();
        original={siteId:owner.siteId,slot:owner.slot,requestId:input.requestId,expectedRevision:1};
      }
      if(name==='read_resume_text_operation'&&(args.section_key!=='projects'||
        originals.get(owner.slot)?.requestId!==args.operation_id))return deny();
      signal?.throwIfAborted();
      assertSocketIdentity(socketPath,socket);
      take({rpc:1,...(original?{nativeWrites:1}:name==='read_resume_text_operation'?{keyReads:1}:{})});
      if(original){
        originals.set(owner.slot,original);
        record({...original,state:'dispatching'});
      }
      const reply=await unixRpc(socketPath,name,args,bearer,'site_api',signal,240_000);
      if(original)record({...original,state:reply.status===200?'acknowledged':reply.status>=500?'UNKNOWN':'rejected',http:reply.status});
      return Response.json(reply.body,{status:reply.status});
    },
  };
}
