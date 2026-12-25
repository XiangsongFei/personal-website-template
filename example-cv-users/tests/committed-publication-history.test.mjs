import test from 'node:test';
import assert from 'node:assert/strict';
import {readHistoryCommand,readHistoryPage} from '../lib/publication/committed-history.ts';
const target='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const meta=(revision,action='update')=>({revision,at:'2026-12-25T15:59:00.000Z',action,slug:'history-test',routeState:'reserved',current:false,
  contact:action==='withdraw'?null:false,email:action==='withdraw'?null:false,links:action==='withdraw'?null:false});

test('Publication history request keys and cursor are exact, safe integers only',()=>{
 for(const before of [0,-1,1.4,'21',9007199254740992,undefined])
   assert.throws(()=>readHistoryCommand('history-list',{tab:'activity',before}),{status:400});
 for(const tab of ['all','review','draft',null])assert.throws(()=>readHistoryCommand('history-list',{tab,before:null}),{status:400});
 assert.throws(()=>readHistoryCommand('history-detail',{revision:1,target:other}),{status:400});
 assert.deepEqual(readHistoryCommand('history-list',{tab:'versions',before:21}),{tab:'versions',before:21});
 assert.deepEqual(readHistoryCommand('history-detail',{revision:1}),{revision:1});
});
test('20-row pagination, response site, ordering, cursor and exact metadata hold',()=>{
 const command={tab:'activity',before:null},items=Array.from({length:20},(_,i)=>meta(21-i));
 const response={siteId:target,items,next:2};
 const page=readHistoryPage(response,target,command);
 assert.equal(page.items.length,20);assert.equal(page.next,2);
 assert.equal(page.items[0].address,'https://sites.example-cv.com/history-test');
 assert.deepEqual(readHistoryPage({siteId:target,items:[meta(1,'publish')],next:null},target,{tab:'activity',before:2}).items.map(r=>r.revision),[1]);
 for(const invalid of [
  {...response,siteId:other},{...response,next:1},{...response,items:items.slice(0,19)},
  {...response,items:[items[0],...items]},{...response,items:[items[0],items[0],...items.slice(2)]},
  {...response,items:[{...items[0],uid:'extra'},...items.slice(1)]},
  {...response,items:[{...items[0],at:'not a timestamp'},...items.slice(1)]},
  {...response,items:[{...items[0],slug:'https://example.org'},...items.slice(1)]},
  {...response,items:[{...items[0],routeState:'dns'},...items.slice(1)]}
 ])assert.throws(()=>readHistoryPage(invalid,target,command));
 assert.throws(()=>readHistoryPage(response,target,{tab:'activity',before:21}));
 assert.throws(()=>readHistoryPage({siteId:target,items:[meta(3,'withdraw')],next:null},target,{tab:'versions',before:null}));
});
