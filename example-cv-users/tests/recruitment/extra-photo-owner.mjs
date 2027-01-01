import {readFileSync} from 'node:fs'
import {randomUUID as id} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeJwt} from 'jose'
import {stack} from './stack.mjs'
import {enrolled,envelope} from './native.mjs'
import {TARGET} from '../../lib/config.ts'
import {renderAdminAi} from '../../scripts/s36-hosted/render-admin-ai.mjs'

const read = (name) =>
  readFileSync('supabase/candidates/' + name + '.sql', 'utf8');
async function setup(t) {

  const server = await stack(t, {
    beforeRest: async ({ sql }) => {
      const settings = { projectRef: TARGET, serverVersionNum: 170012 };
      async function execute(step, ddl) {
        console.log('local stage', step);
        await sql(ddl);
      }
      await execute('offline meter definitions', renderAdminAi(settings).sql);
      // The V58 file dispatcher and the recruitment extension share the existing test stack.
      await execute(
        'history and local predecessor',
        `BEGIN;
   GRANT ecv_product_writer,ecv_product_request TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;
   ${read('v58-owner-files/file-objects.closed')}
   CREATE POLICY fixture_runtime ON cv_v41_files.runtime TO postgres USING(singleton) WITH CHECK(singleton);
   GRANT CREATE ON SCHEMA cv_product_api TO ecv_product_writer;
   SET LOCAL ROLE ecv_product_writer;
   ${read('admin-history/history')}
   REVOKE ALL ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION cv_product_api.private_text_history(uuid,text,text,bigint,bigint,uuid) TO ecv_product_request;
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_api FROM ecv_product_writer;
   GRANT CREATE ON SCHEMA cv_product_gate TO ecv_product_request;
   SET LOCAL ROLE ecv_product_request;
   ${read('v58-owner-files/dispatcher-file-cases')};
   RESET ROLE;
   REVOKE CREATE ON SCHEMA cv_product_gate FROM ecv_product_request;
   REVOKE ecv_product_writer,ecv_product_request FROM postgres GRANTED BY postgres RESTRICT;
   UPDATE cv_product_private.ai_runtime SET enabled=true,day_limit_nanos=90000000,month_limit_nanos=90000000;
   COMMIT;`,
      );
      await sql(`BEGIN;
 ALTER TABLE cv_v41_files.runtime ADD COLUMN history_enabled boolean NOT NULL DEFAULT false;
 ${read('j5-managed-history/ordinary-retention')}
 ${read('j5-managed-history/replace-file-reads')}
 COMMIT;`,true);

      await sql("UPDATE cv_v41_files.runtime SET enabled=true WHERE singleton")
      await sql('BEGIN;'+read('p1777-photo/cold')+'COMMIT;')
    }
  })
  return server
}
test('isolated signed PG17: additional verified owner and rollback',async t=>{
 const db=await setup(t)
 const {sql}=db
 const profiles=[]
 for(const tag of ['alice','ben','cara','extra','outside'])profiles.push(await enrolled(db,tag))
 const original=profiles.slice(0,3).map(p=>p.id)
 await sql("UPDATE cv_v41_files.runtime SET photo_owners=ARRAY['"+original.join("'::uuid,'")+"'::uuid] WHERE singleton")
 const inventory=()=>sql("select jsonb_agg(jsonb_build_array(proname,encode(sha256(convert_to(prosrc,'UTF8')),'hex'),oid,proacl,proowner,proconfig) order by proname)::text from pg_proc where pronamespace='cv_v41_files'::regnamespace and proname in ('owner_files','owner_slots','r2_receipt')")
 const before=await inventory()
 console.log('digest',JSON.parse(before).map(r=>r.slice(0,2)))
 const rpc=async(p,op,args,status=200)=>{
  const signed=await envelope(db,p,op,args)
  const response=await db.wire('/rpc/ecv_account_text_v1','POST',signed,p.token)
  assert.equal(response.status,status,op+' '+response.status+' '+response.body?.code)
  return response.body
 }
 const caps=async()=>Promise.all(profiles.map(async p=>(await rpc(p,'owner_file_catalog',{})).capabilities.legacyWriteOnly))
 assert.deepEqual(await caps(),[false,false,false,true,true])
 const action=(name,p=profiles[3],expiry='2040-01-01Z',after='')=>sql("BEGIN;SET LOCAL ecv.photo_owner_action='"+name+
  "';SET LOCAL ecv.photo_owner_uid='"+p.id+"';SET LOCAL ecv.photo_owner_site='"+p.site+
  "';SET LOCAL ecv.photo_owner_until='"+expiry+"';"+read('verified-owner/transition')+after+"COMMIT;")
 const existing=async()=>assert.deepEqual(JSON.parse(await sql('SELECT to_json(photo_owners)::text FROM cv_v41_files.runtime')),original)
 await assert.rejects(action('up',undefined,undefined,'SELECT 1/0;'),{code:'22012'})
 assert.equal(await inventory(),before)
 await action('up')
 await existing()
 assert.deepEqual(await caps(),[false,false,false,true,true])
 await assert.rejects(action('up'),{code:'42701'})
 await assert.rejects(action('admit',profiles[0]),{code:'P0001'})
 await assert.rejects(action('admit',{...profiles[3],site:profiles[4].site}),{code:'P0001'})
 await assert.rejects(action('admit',profiles[3],'2020-01-01Z'),{code:'P0001'})
 await action('admit')
 await assert.rejects(action('admit',profiles[4]),{code:'P0001'})
 await assert.rejects(action('down'),{code:'P0001'})
 await existing()
 assert.deepEqual(await caps(),[false,false,false,false,true])
 const upload=async(kind,size,p=profiles[3])=>{
  const requestId=id(),digest='8'.repeat(64)
  const {claim}=await rpc(p,'owner_upload_admission',{action:'prepare',args:{kind,size,requestId,digest,fingerprint:'e'.repeat(64),name:'synthetic.png'}})
  const receipt={uid:p.id,sid:decodeJwt(p.token).session_id,siteId:p.site,requestId,assetId:claim.id,objectVersion:claim.objectVersion,kind,size,sha256:digest}
  if(kind==='image'){
   await sql("UPDATE cv_v41_files.runtime SET extra_photo_until=clock_timestamp()-interval '1 second' WHERE singleton")
   assert.deepEqual(await caps(),[false,false,false,true,true])
   await rpc(p,'owner_upload_admission',{action:'prepare',args:{kind,size,requestId:id(),digest,fingerprint:'e'.repeat(64),name:'expired.png'}},400)
  }
  const reserved=await rpc(p,'owner_internal_r2_receipt',{...receipt,action:'reserve'})
  assert.equal(reserved.state,'pending')
  await assert.rejects(action('stop'),{code:'P0001'})
  const sealed=await rpc(p,'owner_internal_r2_receipt',{...receipt,action:'seal',nativeVersion:id()})
  assert.equal(sealed.state,'ready')
 }
 for(const p of profiles.slice(0,3))await upload('avatar',262144,p)
 await upload('avatar',262144)
 await upload('image',819200)
 await db.restart()
 assert.deepEqual(await caps(),[false,false,false,true,true])
 await action('stop')
 await existing()
 assert.deepEqual(await caps(),[false,false,false,true,true])
 await action('down')
 assert.equal(await inventory(),before)
 await existing()
 assert.deepEqual(await caps(),[false,false,false,true,true])
 const files=(await rpc(profiles[3],'owner_file_catalog',{})).files
 assert.deepEqual(files.map(x=>x.size).sort(),[262144,819200])
 for(const file of files){
  const pin=await rpc(profiles[3],'owner_fixed_asset',{assetId:file.id,sha256:file.sha256})
  assert.equal(pin.assetId,file.id)
  assert.equal(pin.size,file.size)
  assert.ok(pin.nativeVersion&&pin.objectVersion)
 }
 await action('up')
 assert.deepEqual(await caps(),[false,false,false,true,true])
 await action('admit')
 assert.deepEqual(await caps(),[false,false,false,false,true])
 await action('stop')
 assert.deepEqual(await caps(),[false,false,false,true,true])
 await existing()
 await action('down')
})

test('five signed identities: the two opt-ins stop independently and down preserves issued files',async t=>{
 const db=await setup(t)
 const {sql}=db
 const users=[]
 for(const tag of ['first','second','third','fourth','fifth','outside'])users.push(await enrolled(db,tag))
 const prior=users.slice(0,3).map(u=>u.id)
 await sql("UPDATE cv_v41_files.runtime SET photo_owners=ARRAY['"+prior.join("'::uuid,'")+"'::uuid] WHERE singleton")
 const members=async()=>assert.deepEqual(JSON.parse(await sql('SELECT to_json(photo_owners)::text FROM cv_v41_files.runtime')),prior)
 const [,,,four,five,six]=users
 const rpc=async(p,op,args,status=200)=>{
  const signed=await envelope(db,p,op,args)
  const response=await db.wire('/rpc/ecv_account_text_v1','POST',signed,p.token)
  assert.equal(response.status,status,op+' '+response.status+' '+response.body?.code)
  return response.body
 }
 const capabilities=async()=>Promise.all(users.map(async u=>
  !(await rpc(u,'owner_file_catalog',{})).capabilities.legacyWriteOnly))
 const inventory=()=>sql("SELECT jsonb_agg(jsonb_build_array(oid,proowner,proconfig,proacl,prosrc) ORDER BY oid)::text FROM pg_proc WHERE pronamespace='cv_v41_files'::regnamespace AND proname IN ('owner_files','owner_slots','r2_receipt')")
 const before=await inventory()
 const expire=new Date(Date.now()+3600000).toISOString()
 const command=(file,mode,seat,p=five,after='',until=expire)=>sql("BEGIN;SET LOCAL ecv."+
  (file==='transition'?'photo_owner_action':'photo_fifth_action')+"='"+mode+
  "';SET LOCAL ecv.photo_owner_slot='"+seat+"';SET LOCAL ecv.photo_owner_uid='"+p.id+
  "';SET LOCAL ecv.photo_owner_site='"+p.site+"';SET LOCAL ecv.photo_owner_until='"+until+
  "';"+read('verified-owner/'+file)+after+'COMMIT;')
 const action=(...args)=>command('fifth',...args)
 const observe=async (seat,p,decision)=>{
  const result=JSON.parse(await sql("BEGIN READ ONLY;SET LOCAL ecv.photo_owner_slot='"+seat+
    "';SET LOCAL ecv.photo_owner_uid='"+p.id+"';SET LOCAL ecv.photo_owner_site='"+p.site+
    "';"+read('verified-owner/observe')+"COMMIT;"))
  assert.equal(result.decision,decision)
  assert.equal(result.publicGrant,false)
  assert.ok(!JSON.stringify(result).includes(p.id)&&!JSON.stringify(result).includes(p.site))
 }
 await observe('four',four,'NEED_FOUR_SCHEMA')
 await observe('four',users[0],'HOLD')
 await observe('four',{...four,site:six.site},'HOLD')
 const error={code:'P0001'}
 await assert.rejects(action('up','five'),error)
 await command('transition','up','four',four)
 await command('transition','admit','four',four)
 await observe('four',four,'ACTIVE_VERIFY_UPLOAD')
 await observe('five',five,'NEED_FIVE_SCHEMA')
 const afterFour=await inventory()
 const onlyFour=[true,true,true,true,false,false]
 const allFive=[true,true,true,true,true,false]
 assert.deepEqual(await capabilities(),onlyFour)
 await assert.rejects(action('up','five',five,'SELECT 1/0;'),{code:'22012'})
 assert.equal(await inventory(),afterFour)
 await action('up','five')
 await assert.rejects(action('up','five'),{code:'42701'})
 await members()
 assert.deepEqual(await capabilities(),onlyFour)
 await assert.rejects(action('admit','other'),error)
 await assert.rejects(action('admit','five',users[0]),error)
 await assert.rejects(action('admit','five',four),error)
 await assert.rejects(action('admit','five',{...five,site:six.site}),error)
 await assert.rejects(action('admit','five',five,'','2020-01-01Z'),error)
 const args=(size,kind='image')=>({kind,size,requestId:id(),digest:'7'.repeat(64),fingerprint:'a'.repeat(64),name:'fixture.png'})
 const prepare=(p,body,status)=>rpc(p,'owner_upload_admission',{action:'prepare',args:body},status)
 await prepare(five,args(65537),400)
 await observe('five',five,'EMPTY_REVIEW_ONLY')
 await observe('five',four,'HOLD')
 await action('admit','five')
 await observe('five',five,'ACTIVE_VERIFY_UPLOAD')
 await assert.rejects(action('admit','five',six),error)
 await assert.rejects(action('stop','five',four),error)
 await assert.rejects(action('down','five'),error)
 assert.deepEqual(await capabilities(),allFive)
 await prepare(six,args(65537),400)
 await prepare(five,args(819201),400)
 await prepare(five,args(262145,'avatar'),400)
 const store=async(p,body,between)=>{
  const {claim}=await prepare(p,body,200)
  if(between)await between()
  const receipt={uid:p.id,sid:decodeJwt(p.token).session_id,siteId:p.site,requestId:body.requestId,assetId:claim.id,objectVersion:claim.objectVersion,kind:body.kind,size:body.size,sha256:body.digest}
  const issued=await rpc(p,'owner_internal_r2_receipt',{...receipt,action:'reserve'})
  assert.equal(issued.state,'pending')
  const sealed=await rpc(p,'owner_internal_r2_receipt',{...receipt,action:'seal',nativeVersion:id()})
  assert.equal(sealed.state,'ready')
  return claim.id
 }
 for(const p of users.slice(0,4))await store(p,args(262144,'avatar'))
 const avatar=await store(five,args(262144,'avatar'))
 const picture=await store(five,args(819200),async()=>{
  await observe('five',five,'HOLD')
  await assert.rejects(action('stop','five'),error)
  await sql("UPDATE cv_v41_files.runtime SET fifth_photo_until=clock_timestamp()-interval '1 second' WHERE singleton")
  assert.deepEqual(await capabilities(),onlyFour)
  await prepare(five,args(65537),400)
 })
 await observe('five',five,'EXPIRED_STOP_FIRST')
 await action('stop','five')
 await observe('five',five,'EMPTY_REVIEW_ONLY')
 await action('admit','five')
 await action('stop','four',four)
 assert.deepEqual(await capabilities(),[true,true,true,false,true,false])
 await action('admit','four',four)
 await db.restart()
 assert.deepEqual(await capabilities(),allFive)
 await action('stop','five')
 await assert.rejects(action('down','five',five,'SELECT 1/0;'),{code:'22012'})
 assert.deepEqual(await capabilities(),onlyFour)
 await action('down','five')
 assert.equal(await inventory(),afterFour)
 assert.deepEqual(await capabilities(),onlyFour)
 await prepare(five,args(65537),400)
 await action('up','five')
 assert.deepEqual(await capabilities(),onlyFour)
 await action('down','five')
 await command('transition','stop','four',four)
 await command('transition','down','four',four)
 assert.equal(await inventory(),before)
 await members()
 assert.deepEqual(await capabilities(),[true,true,true,false,false,false])
 const files=(await rpc(five,'owner_file_catalog',{})).files
 assert.deepEqual(files.map(f=>f.id).sort(),[avatar,picture].sort())
 for(const f of files){
  const pin=await rpc(five,'owner_fixed_asset',{assetId:f.id,sha256:f.sha256})
  assert.equal(pin.size,f.size)
  assert.equal(pin.assetId,f.id)
  assert.ok(pin.objectVersion&&pin.nativeVersion)
 }
})
