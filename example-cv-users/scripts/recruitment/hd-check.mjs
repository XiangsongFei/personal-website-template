import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setup as setupWorker} from '../../tests/recruitment/worker.mjs';
export async function verifyHd({db,a,b,t,api,person,slot,legacy}){
 const source=i=>readFileSync(join(process.env.ECV_SYNTHETIC_PHOTOS,i+'-png-v2.png'));
 const id=x=>createHash('sha256').update('file-pilot-v1:'+x.id).digest('hex');
 const digest=[id(a),id(b)].join(',');
 const upload=(me,k,data,key=randomUUID())=>me.visit('/api/files/upload',data,'POST',{
   'Content-Type':'image/png','X-Asset-Kind':k,'X-Asset-Name':'synthetic.png','X-Request-Id':key});
 assert.equal((await upload(person,'image',source(2))).status,413);
 await db.sql("UPDATE cv_v41_files.runtime SET enabled=false WHERE singleton");
 await db.sql(readFileSync('supabase/candidates/p1381-photo/upgrade.sql','utf8'),true);
 await db.sql("UPDATE cv_v41_files.runtime SET enabled=true WHERE singleton");
 const hd=await setupWorker(t,undefined,db,undefined,false,{digest,photoMode:'png-v2'});
 const first=await hd.session('native-person',false),other=await hd.session('native-business',false);
 const list=me=>api(me,'/api/files');
 assert.equal((await list(first)).capabilities.photoProfile,undefined);
 assert.equal((await upload(first,'image',source(2))).status,413);
 await db.sql("UPDATE cv_v41_files.runtime SET photo_owners=ARRAY['"+a.id+"'::uuid] WHERE singleton");
 const notEligible=await list(other);
 assert.equal(notEligible.capabilities.photoProfile,undefined);
 assert.equal((await upload(other,'image',source(2))).status,413);
 const catalog=await list(first);
 assert.equal(catalog.capabilities.photoProfile,'png-v2');
 assert.ok(catalog.capabilities.pngOnly&&!catalog.capabilities.pdf);
 assert.equal(catalog.references[slot],legacy);
 const read=async(me,asset,data)=>{
  const sha=createHash('sha256').update(data).digest('hex');
  const r=await me.visit('/api/files/'+asset+'/content',undefined,'GET',{'X-Asset-Expected-Sha256':sha});
  assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),data);
 };
 const assign=async(me,slot,assetId)=>{
  const v=(await list(me)).revision;
  await api(me,'/api/files/reference',{requestId:randomUUID(),expectedRevision:v,slot,assetId});
  assert.equal((await list(me)).references[slot],assetId??undefined);
 };
 assert.equal((await upload(first,'avatar',source(2))).status,413);
 assert.equal((await upload(first,'image',Buffer.alloc(819201))).status,413);
 assert.equal((await upload(first,'image',Buffer.alloc(100000))).status,400);
 assert.equal((await list(first)).files.length,catalog.files.length);
 const ids=[];
 for(const [n,kind]of [[1,'avatar'],[2,'image'],['chart','image'],[6,'image']]){
  const data=source(n),r=await upload(first,kind,data);
  console.log('native v2',kind,n,data.length,r.status);assert.equal(r.status,200);
  const {assetId}=await r.json();assert.ok(assetId);ids.push(assetId);
  await assign(first,kind==='avatar'?'avatar':slot,assetId);
  await read(first,assetId,data);
 }
 const again=await hd.session('native-person',false);
 assert.equal((await list(again)).references[slot],ids[3]);
 await read(again,ids[1],source(2));
 await assign(again,slot,null);await assign(again,slot,legacy);
 await assign(again,slot,ids[2]);await assign(again,'avatar',null);
 await assign(again,'avatar',ids[0]);
 assert.equal((await list(other)).files.length,0);
 const foreign=await other.visit('/api/files/'+ids[1]+'/content',undefined,'GET',{'X-Asset-Expected-Sha256':createHash('sha256').update(source(2)).digest('hex')});
 assert.ok([403,404].includes(foreign.status));
 assert.equal((await list(other)).files.length,0);
 await db.sql("UPDATE cv_v41_files.runtime SET photo_owners='{}' WHERE singleton");
 const withdrawn=await list(again);
 assert.equal(withdrawn.capabilities.legacyWriteOnly,true);
 assert.equal((await upload(again,'image',source(2))).status,413);
 await read(again,ids[2],source('chart'));
 const retained=await list(person);
 assert.equal(retained.capabilities.legacyWriteOnly,true);
 assert.equal(retained.files.length,catalog.files.length+4);
 assert.equal((await upload(person,'image',source(2))).status,413);
 await assign(again,slot,legacy);
 assert.equal((await list(person)).references[slot],legacy);
 console.log('HD upload/read/re-login/replace/detach/restore existing references/owner isolation OK');
}
