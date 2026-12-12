import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {emptyTextContent,textCommand,textCommandDigest,textSections} from '../../lib/editor/resume-text.ts';
import {prepareIntroduction} from '../../lib/editor/introduction-dto.ts';
import {receipt,preview,requireDenial,privatePilot,observeControl} from './browser.mjs';
import {observePrivate} from './observer.mjs';

const hash=t=>createHash('sha256').update(t).digest('hex');
const siteId=randomUUID(), requestId=randomUUID();
const translations={zh:'合成简介',en:'Offline sample'};
const introduction={state:'ready',siteId,revision:1,record:{id:requestId,position:0,translations}};

test('introduction receipt requires matching command, revision and digest',async()=>{
  const {body,digest}=prepareIntroduction({siteId,revision:0,record:null},translations,requestId);
  const reply={state:'saved',draft:introduction,requestId,digest:await digest,changed:true};
  const result=await receipt('introduction',reply,body);
  assert.deepEqual(result,{site:hash(siteId),row:{zh:hash(translations.zh),en:hash(translations.en),revision:1,receipt:hash(requestId)}});
  await assert.rejects(receipt('introduction',{...reply,digest:'wrong'},body));
});

test('nine section responses use the posted key and digest and the complete saved preview',async()=>{
  const sections=[];
  for(const section of textSections){
    const content=emptyTextContent(section);
    const zh='样本'+section,en='Example '+section;
    const field=({profile:'name',contact:'availability',skills:'items',awards:'name',links:'linkedInLabel','site-text':'experience'})[section]??'title';
    if(content.entries)content.entries.push({id:randomUUID(),position:0,translations:{},
      ...(section==='education'?{category:null}:{}),...(section==='projects'?{methods:{zh:[],en:[]}}:{})});
    const labels=content.navigation??content.entries?.[0].translations??content.translations;
    labels.zh={...labels.zh,[field]:zh};
    labels.en={...labels.en,[field]:en};
    const snapshot={section,siteId,content,revision:1};
    const posted=textCommand({section,siteId,content,requestId:randomUUID(),expectedRevision:0});
    const reply={state:'saved',snapshot,digest:await textCommandDigest(posted),requestId:posted.requestId};
    const actual=await receipt(section,reply,posted);
    assert.deepEqual(actual.row,{zh:hash(zh),en:hash(en),revision:1,receipt:hash(posted.requestId)});
    await assert.rejects(receipt(section,{...reply,requestId:randomUUID()},posted));
    sections.push(snapshot);
  }
  const body={state:'ready',snapshot:{siteId,introduction,sections}};
  const read=preview(body);
  assert.equal(Object.keys(read.values).length,10);
  assert.equal(read.values['site-text'].en,hash('Example site-text'));
  sections.pop();
  assert.throws(()=>preview(body));
});

test('observer fails closed on absent owner or unreadable tables and always rolls back',async()=>{
  for(const failure of [true,false]){
    const calls=[];
    const client={async query(text,params){
      calls.push(text);
      if(params&&failure)throw Error('unavailable');
      return {rows:[]};
    }};
    await assert.rejects(observePrivate(client,randomUUID()),failure?/unavailable/:/not visible/);
    assert.match(calls[0],/READ ONLY$/);
    assert.equal(calls.at(-1),'ROLLBACK');
  }
});

test('operator must preserve original keys and only continue after confirmed UI refusal',()=>{
  assert.throws(()=>privatePilot({}),assert.AssertionError);
  const observed={waitMs:301000,saveStatus:403,editsInPage:true,successNotice:false};
  requireDenial(observed);
  for(const altered of [{waitMs:300000},{saveStatus:200},{editsInPage:false},{successNotice:true}]){
    assert.throws(()=>requireDenial({...observed,...altered}),assert.AssertionError);
  }
});

test('control preserves a site request before failing and releases its listener',async()=>{
  const {EventEmitter}=await import('node:events');
  const page=Object.assign(new EventEmitter(),{goto:async url=>{page.url=()=>url;}});
  const records=[];
  await assert.rejects(observeControl({page,signIn:async p=>{
    p.emit('request',{url:()=>new URL('/api/sites/setup',p.url()).href,method:()=>'POST'});
  },record:(step,row)=>records.push([step,row])}),assert.AssertionError);
  assert.deepEqual(records,[['control',{siteMethods:['POST'],dashboard:false}]]);
  assert.equal(page.listenerCount('request'),0);
});
