import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readRenameCommand,readRenameReply} from '../lib/publication/address-rename.ts';
import {addressRenameMarker,fullPublicationMarker,forgetFullPublication} from '../lib/publication/j6-release-contract.ts';
const site=randomUUID(),snapshot=randomUUID();
const command={slug:'new-site',oldSlug:'prior-site',oldState:'verified',publicationRevision:1,
 snapshotId:snapshot,requestId:randomUUID(),accept:true};
const confirmed={state:'confirmed',siteId:site,requestId:command.requestId,slug:command.slug,publicationRevision:1,snapshotId:snapshot};
test('P75 rename commands only recognize a real label, exact prior pointer, and explicit consent',()=>{
 assert.deepEqual(readRenameCommand('rename',command),command);
 assert.equal(readRenameCommand('rename-status',null),null);
 assert.deepEqual(readRenameCommand('rename-check',{slug:'name-123'}),{slug:'name-123'});
 for(const mutation of [{slug:'admin'},{slug:'https://sites.example-cv.com/new'},{slug:'New-Site'},{slug:'xn--new'},
  {slug:command.oldSlug},{accept:false},{oldState:'dns'},{publicationRevision:0},{snapshotId:'bad'},{requestId:'bad'},{force:true}]){
  assert.throws(()=>readRenameCommand('rename',{...command,...mutation}));
 }
 assert.throws(()=>readRenameCommand('rename-status',{}));
 assert.throws(()=>readRenameCommand('rename-check',{slug:'new-site',siteId:site}));
});
test('P75 exact receipt binds site, request, label, revision and public snapshot',()=>{
 assert.deepEqual(readRenameReply('rename',confirmed,site,command),confirmed);
 assert.deepEqual(readRenameReply('rename-receipt',{state:'unknown'},site,command),{state:'unknown'});
 assert.throws(()=>readRenameReply('rename',{state:'unknown'},site,command));
 for(const mutation of [{siteId:randomUUID()},{requestId:randomUUID()},{slug:'wrong-slug'},{snapshotId:null},
  {publicationRevision:2},{privateDraft:'hidden'}]){
  assert.throws(()=>readRenameReply('rename',{...confirmed,...mutation},site,command));
 }
 assert.throws(()=>readRenameReply('rename-check',{available:'true'},site,{slug:'new-site'}));
 assert.throws(()=>readRenameReply('rename-status',{enabled:true,secret:'x'},site,null));
});
test('P75 receipt marker survives same-scope refresh but cannot survive account switch',()=>{
 let data={};
 const storage={setItem(key,value){data[key]=value;},removeItem(key){delete data[key];}};
 Object.defineProperty(globalThis,'sessionStorage',{value:new Proxy(storage,{ownKeys:()=>Object.keys(data),
  getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true})}),configurable:true});
 try{
  for(const scope of ['a','b']){
   storage.setItem(fullPublicationMarker(scope),'pending publication');
   storage.setItem(addressRenameMarker(scope),'pending rename');
  }
  storage.setItem('other','unrelated');
  forgetFullPublication('a');
  assert.deepEqual(Object.keys(data).sort(),[addressRenameMarker('a'),fullPublicationMarker('a'),'other'].sort());
  forgetFullPublication();
  assert.deepEqual(data,{other:'unrelated'});
 }finally{delete globalThis.sessionStorage;}
});
