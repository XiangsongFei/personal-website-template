import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realAuthority,TEST_KEY,TEST_ORIGIN} from '../../auth-fixture.mjs';
import {runtime} from '../../runtime.mjs';
import {startPostgres} from '../../../scripts/s5/local-postgres.mjs';
import {postgresRepository} from '../../../scripts/s5/postgres-repository.mjs';
import {textPostgresBindings} from '../../../lib/publication/postgres-text.node.mjs';
import {install,openPublication} from './install.mjs';

export async function persistentApp(t,{origin=TEST_ORIGIN,closed=false}={}){
  const db=await startPostgres();
  t.after(()=>db.close());
  const auth=await realAuthority();
  await install(db,[auth.ids.A,auth.ids.B]);
  if(!closed)await openPublication(db);
  const errors=[];
  const reportError=(op,error)=>{
    console.error('Local RPC failed',op,error.code??error.name);
    errors.push(error);
  };
  let worker;
  let generation=0;
  async function boot(){
    const repository=postgresRepository(db);
    const admissions=new Map(); // Synthetic AI only, discarded with this Worker.
    const serviceBindings=textPostgresBindings({identify:auth.principal,...repository,reportError});
    const instance=runtime({
      compatibilityFlags:['nodejs_compat','enable_request_signal'],
      bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_APP_ORIGIN:origin,
        USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,
        USERS_CURRENT_PASSWORD_POLICY:'ON',USERS_AI_MODE:'mock',USERS_J5_METADATA_MODE:'candidate',
        USERS_INTRODUCTION_MODE:'synthetic',USERS_RESUME_TEXT_MODE:'synthetic',
        USERS_RESUME_TEXT_PREVIEW_MODE:'batched-private',USERS_J6_OWNER_MODE:'text-postgres',
        USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},
      serviceBindings:{...serviceBindings,async USERS_AI_ADMISSION(request){
        const actor=auth.principal(request);
        if(!actor||actor.recovery)return Response.json({state:'denied'});
        const {action,args}=await request.json();
        const key=actor.sid+':'+args.requestId;
        const prior=admissions.get(key);
        if(prior&&prior.fingerprint!==args.fingerprint)return Response.json({state:'conflict'});
        if(action==='receipt')return Response.json({state:prior?.state??'unknown',requestId:args.requestId});
        if(action==='reserve'&&!prior){
          const binding=args.binding;
          if(binding){
            const mine=await repository.ownerQuery({uid:actor.id,sid:actor.sid},'get_my_site',{});
            if(binding.siteId!==mine.site.id)return Response.json({state:'denied'});
            if(binding.section==='introduction'&&binding.revision!==mine.site.draft_revision)
              return Response.json({state:'stale'});
          }
          const permit=randomUUID();
          admissions.set(key,{state:'pending',permit,fingerprint:args.fingerprint});
          return Response.json({state:'reserved',permit});
        }
        if(action==='finish'&&prior?.state==='pending'&&prior.permit===args.permit){
          prior.state=args.state;
          return Response.json({state:'settled'});
        }
        return Response.json({state:'denied'});
      }},
      async outboundService(request){
        const url=new URL(request.url);
        assert.equal(url.origin,'https://users.auth.example.invalid');
        const actor=auth.principal(request);
        const response=await auth.fetch(request);
        if(response.ok&&url.pathname==='/auth/v1/token'&&url.search==='?grant_type=password'){
          const session=await response.clone().json();
          const identity=auth.principal(new Request(request.url,{headers:{Authorization:'Bearer '+session.access_token}}));
          assert.ok(identity&&!identity.recovery);
          await repository.register(identity);
        }
        if(response.ok&&url.pathname==='/auth/v1/logout'&&actor)await repository.revoke(actor);
        return response;
      },
    });
    worker=instance;
    await instance.ready;
    generation++;
  }
  t.after(async()=>{
    if(worker)await worker.dispose();
    assert.deepEqual(errors,[]);
  });
  await boot();
  return {db,auth,dispatchFetch:(...args)=>worker.dispatchFetch(...args),
    async restart(database){
      await worker.dispose();
      worker=undefined;
      if(database)await db.restart();
      await boot();
      t.diagnostic('Worker generation '+generation+' / PG restart '+database);
    },
    async inspect(id){
      const uid=auth.ids[id.toUpperCase()];
      assert.ok(uid);
      // Independent SQL observer. Never used by the Worker or public projection.
      const result=await db.sql(`SELECT jsonb_build_object('siteId',s.id,'revision',p.publication_revision,
        'snapshotId',p.snapshot_id,'slug',split_part(d.hostname_normalized,'.',1),'draftRevision',s.draft_revision,
        'publishedAt',(SELECT max(changed_at) FROM site_private.publication_revisions WHERE site_id=s.id AND state='published'),
        'introduction',(SELECT content#>'{entries,0,translations}' FROM site_private.resume_text_revisions
           WHERE site_id=s.id AND section='introduction' ORDER BY revision DESC LIMIT 1),
        'profile',(SELECT jsonb_build_object('zh',content#>>'{translations,zh,name}','en',content#>>'{translations,en,name}')
           FROM site_private.resume_text_revisions WHERE site_id=s.id AND section='profile' ORDER BY revision DESC LIMIT 1))
        FROM site_data.sites s JOIN site_data.site_publications p ON p.site_id=s.id
        LEFT JOIN site_data.site_domains d ON d.site_id=s.id WHERE s.owner_auth_user_id='${uid}';`);
      return JSON.parse(result);
    }};
}
