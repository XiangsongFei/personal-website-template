import {digest} from '../../../lib/config.ts';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {decodeJwt} from 'jose';
import {realAuthority,TEST_KEY,TEST_ORIGIN} from '../../auth-fixture.mjs';
import {runtime} from '../../runtime.mjs';
import {startPostgres} from '../../../scripts/s5/local-postgres.mjs';
import {jsonSQL} from '../../../scripts/s5/postgres-repository.mjs';
import {managedMode} from '../../../lib/site/managed-product.ts';
import {prepareManagedFixture,installManaged,activateManaged} from './install.mjs';

const dbOrigin='https://users.auth.example.invalid';
const draftCalls={
  prepare_private_workspace:'',get_my_site:'',
  read_introduction:"(a->>'target')::uuid",
  read_resume_text:"(a->>'target')::uuid,a->>'section_key'",
  save_text_draft:"(a->>'target')::uuid,a->'input',a->>'canonical_request'",
  save_resume_text:"a->'input',a->>'canonical'",
  read_text_publication_operation:"(a->>'target')::uuid,a->>'operation',a->'input',a->>'canonical_request'",
  read_resume_text_operation:"(a->>'target')::uuid,a->>'section_key',(a->>'operation_id')::uuid,a->>'request_digest',(a->>'basis')::bigint",
  read_introduction_receipt:"(a->>'target')::uuid,(a->>'operation_id')::uuid,a->>'request_digest',(a->>'basis')::bigint",
};
const known={'42501':403,'22023':400,PT404:404,PT409:409,PT503:503};

export async function managedApp(t,{origin=TEST_ORIGIN,closed=false,authOptions={},directory='dist',restricted=false}={}){
  const db=await startPostgres();
  t.after(()=>db.close());
  const auth=await realAuthority(authOptions);
  const secret=randomBytes(32).toString('hex');
  await prepareManagedFixture(db,secret);
  await installManaged(db);
  if(!closed)await activateManaged(db);
  const errors=[],calls=[],controls={};
  if(restricted)controls.pins=await digest('isolated-users\0s5-owner\0'+auth.ids.A);
  let worker,generation=0;
  const identify=req=>auth.principal(req);
  const claims=req=>decodeJwt(req.headers.get('authorization').slice(7));
  const roleSQL=(actor,statement)=>`BEGIN; SET LOCAL statement_timeout='6s';
    SET LOCAL request.method='POST';
    DO $$ BEGIN PERFORM set_config('request.jwt.claims',(${jsonSQL(actor)})::text,true); END $$;
    ${statement}; COMMIT;`;
  async function text(actor,op,args){
    assert.ok(Object.hasOwn(draftCalls,op));
    return JSON.parse(await db.sql(roleSQL(actor,`SELECT cv_product_api.${op}(${draftCalls[op]}) FROM (SELECT ${jsonSQL(args)} a) x`),'s5_gateway'));
  }
  async function signed(actor,route,wire){
    assert.ok(['ecv_s5_text_v1','ecv_s5_public_v1'].includes(route));
    const role=actor?'authenticated':'anon';
    const invocation=`SET LOCAL ROLE ${role};
      SELECT public.${route}(a->>'payload',a->>'proof') FROM (SELECT ${jsonSQL(wire)} AS a) x`;
    return JSON.parse(await db.sql(roleSQL(actor??{role},invocation),'authenticator'));
  }
  async function rpc(req){
    const route=new URL(req.url).pathname.split('/').at(-1);
    assert.equal(req.method,'POST');
    assert.equal(req.headers.has('cookie'),false);
    assert.equal(req.headers.get('apikey'),TEST_KEY);
    const wire=await req.json();
    const {payload,proof}=wire;
    assert.equal(createHmac('sha256',secret).update(payload).digest('hex')===proof,true);
    const envelope=JSON.parse(payload);
    const {op,args,uid,sid}=envelope;
    assert.equal(envelope.project,'isolated-users');
    const pub=route==='ecv_s5_public_v1';
    if(pub){
      assert.equal(req.headers.has('authorization'),false);
      assert.equal(op,'s5_public');
    }else{
      const identity=identify(req);
      if(!identity||identity.recovery||identity.id!==uid||identity.sid!==sid)
        return Response.json({code:'42501'},{status:403});
    }
    const actor=pub?null:claims(req);
    calls.push({route,op,view:args.view_key});
    if(controls.before)await controls.before({route,op,args,actor,wire,signed,text});
    // Only the existing V58 facade is simulated at its HTTP boundary. Its
    // actual draft routines and both new signed SQL dispatchers run in PG.
    const result=route==='ecv_account_text_v1'?await text(actor,op,args):await signed(actor,route,wire);
    return Response.json(result);
  }
  async function register(actor,enabled){
    assert.ok(actor&&!actor.recovery);
    await db.sql(`SELECT cv_product_private.s5_test_session((a->>'id')::uuid,(a->>'sid')::uuid,${enabled?'true':'false'})
      FROM (SELECT ${jsonSQL({id:actor.id,sid:actor.sid})} a) x`,'s5_identity');
  }
  async function boot(){
    const admissions=new Map();
    worker=runtime({compatibilityFlags:['nodejs_compat','enable_request_signal'],
      bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',USERS_APP_ORIGIN:origin,
        USERS_SUPABASE_URL:dbOrigin,USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_CURRENT_PASSWORD_POLICY:'ON',
        ...(restricted?{USERS_S5_OWNER_PINS:controls.pins}:{}),USERS_AI_MODE:'mock',USERS_S5_MANAGED_MODE:'signed-v1',USERS_PRODUCT_TEXT_MODE:managedMode,USERS_PRODUCT_RPC_SECRET:secret},
      serviceBindings:{async USERS_AI_ADMISSION(req){
        const actor=identify(req);
        if(!actor||actor.recovery)return Response.json({state:'denied'});
        const {action,args}=await req.json(),key=actor.sid+':'+args.requestId;
        const prior=admissions.get(key);
        if(prior&&prior.fingerprint!==args.fingerprint)return Response.json({state:'conflict'});
        if(action==='receipt')return Response.json({state:prior?.state??'unknown',requestId:args.requestId});
        if(action==='reserve'&&!prior){
          const mine=await text(claims(req),'get_my_site',{});
          if(args.binding&&args.binding.siteId!==mine.site.id)return Response.json({state:'denied'});
          if(args.binding?.section==='introduction'&&args.binding.revision!==mine.site.draft_revision)
            return Response.json({state:'stale'});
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
      async outboundService(req){
        try{
          const url=new URL(req.url);
          assert.equal(url.origin,dbOrigin);
          if(url.pathname.startsWith('/rest/v1/rpc/'))return await rpc(req);
          assert.ok(url.pathname.startsWith('/auth/v1/'));
          const actor=identify(req);
          const result=await auth.fetch(req);
          if(result.ok&&url.pathname==='/auth/v1/token'&&url.search==='?grant_type=password'){
            const session=await result.clone().json();
            await register(identify(new Request(req.url,{headers:{Authorization:'Bearer '+session.access_token}})),true);
          }
          if(result.ok&&url.pathname==='/auth/v1/logout'&&actor)await register(actor,false);
          return result;
        }catch(error){
          if(Object.hasOwn(known,error.code))return Response.json({code:error.code},{status:known[error.code]});
          errors.push(error);
          console.error('Unexpected local gateway error',error.code??error.name);
          return Response.json({code:'UNAVAILABLE'},{status:503});
        }
      },
    },directory);
    await worker.ready;
    generation++;
  }
  t.after(async()=>{
    if(worker)await worker.dispose();
    assert.deepEqual(errors,[]);
  });
  await boot();
  return {db,auth,calls,controls,dispatchFetch:(...args)=>worker.dispatchFetch(...args),
    async restart(database){
      await worker.dispose();worker=undefined;
      if(database)await db.restart();
      await boot();
      t.diagnostic('Managed Worker generation '+generation+' / PG restart '+database);
    },
    async inspect(id){
      const uid=auth.ids[id.toUpperCase()];
      assert.ok(uid);
      const result=await db.sql(`SELECT jsonb_build_object('siteId',w.site_id,'revision',coalesce(a.publication_revision,0),
        'snapshotId',e.snapshot_id,'slug',a.slug,
        'draftRevision',coalesce(i.rev,0),'introduction',i.content#>'{entries,0,translations}',
        'publishedAt',(SELECT max(changed_at) FROM cv_product_private.s5_events WHERE site_id=w.site_id AND snapshot_id IS NOT NULL),
        'profile',jsonb_build_object('zh',p.content#>>'{translations,zh,name}','en',p.content#>>'{translations,en,name}'))
        FROM cv_product_private.workspaces w LEFT JOIN cv_product_private.s5_addresses a USING(site_id)
        LEFT JOIN cv_product_private.s5_events e ON e.site_id=w.site_id AND e.publication_revision=a.publication_revision
        LEFT JOIN LATERAL (SELECT * FROM cv_product_private.revisions WHERE site_id=w.site_id AND section='profile' ORDER BY rev DESC LIMIT 1) p ON true
        LEFT JOIN LATERAL (SELECT * FROM cv_product_private.revisions WHERE site_id=w.site_id AND section='introduction' ORDER BY rev DESC LIMIT 1) i ON true
        WHERE w.owner_id='${uid}'`);
      return JSON.parse(result);
    }};
}
