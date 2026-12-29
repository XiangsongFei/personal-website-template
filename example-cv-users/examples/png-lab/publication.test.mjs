import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspect,project,workspace} from './publication.mjs';
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const png=b=>new Blob([b],{type:'image/png'});
const decode=async blob=>assert.equal(blob.type,'image/png');
const ref=(w,slot,assetId)=>({requestId:crypto.randomUUID(),slot,assetId,expectedRevision:w.revision});
test('malformed, damaged, empty, oversized and wrong type',async()=>{
 const copy=Buffer.from(bytes);copy[30]^=1;
 for(const file of [png(bytes.slice(3)),png(copy),png(''),png(new Uint8Array(65537)),new Blob([bytes])])await assert.rejects(inspect(file),/SIZE_OR_TYPE|INVALID_PNG/);
});
for(const slot of ['avatar',project]){
 test(slot+' private and public versions diverge until explicit publication',async()=>{
  const w=workspace(),a=await w.upload(slot,png(bytes),decode);
  assert.deepEqual(w.draft,{});
  w.save(ref(w,slot,a));assert.deepEqual(w.visitor,{});
  assert.equal(w.publish(1),1);assert.equal(w.publish(1),1);
  const b=await w.upload(slot,png(bytes),decode);
  w.save(ref(w,slot,b));assert.equal(w.visitor[slot],a);w.publish(2);
  w.save(ref(w,slot,null));assert.equal(w.visitor[slot],b);w.publish(3);
  assert.deepEqual(w.visitor,{});w.restore(1,3);
  assert.deepEqual(w.visitor,{});assert.equal(w.draft[slot],a);
  assert.equal(w.history()[2][slot],b);assert.throws(()=>{w.history()[1][slot]=b;},TypeError);
  assert.throws(()=>w.publish(3),/STALE/);w.publish(4);
  w.restore(0,4);assert.equal(w.visitor[slot],a);assert.deepEqual(w.draft,{});
 });
}
test('failed decode, offline upload and reply loss do not double-write',async()=>{
 const w=workspace();
 await assert.rejects(w.upload('avatar',png(bytes),decode,'offline'),/OFFLINE/);
 await assert.rejects(w.upload('avatar',png(bytes),()=>{throw Error('DECODE');}),/DECODE/);
 const id=await w.upload('avatar',png(bytes),decode),cmd=ref(w,'avatar',id);
 assert.throws(()=>w.save(cmd,'offline'),/OFFLINE/);assert.equal(w.revision,0);
 assert.throws(()=>w.save(cmd,'lost-reply'),/UNKNOWN/);assert.equal(w.save(cmd),1);
 assert.throws(()=>w.save({...cmd,assetId:null}),/CONFLICT/);
 assert.throws(()=>w.save(ref(w,project,id)),/MISSING/);
 assert.throws(()=>w.save({...cmd,requestId:crypto.randomUUID()}),/STALE/);
 assert.throws(()=>w.save(ref(w,'pdf-zh',id)),/COMMAND/);
 assert.equal(w.revision,1);assert.deepEqual(w.visitor,{});
});
test('project detach keeps avatar and original version intact',async()=>{
 const w=workspace();for(const s of ['avatar',project])w.save(ref(w,s,await w.upload(s,png(bytes),decode)));
 w.publish(2);w.save(ref(w,project,null));assert.equal(w.draft.avatar,w.visitor.avatar);
 assert.ok(w.visitor[project]);assert.equal(w.draft[project],undefined);
});
