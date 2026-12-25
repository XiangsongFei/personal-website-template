import assert from 'node:assert/strict';
import test from 'node:test';
import {projectHistoryFixture,verifyProjectHistory} from '../scripts/s410/history-acceptance.mjs';
import {compareHistory} from '../lib/history/model.ts';
import {contentFromRevision,historyQuery,parseHistoryPage,parseVersionDetail} from '../lib/history/projection.ts';

const ids=['32a90476-ec3a-4417-a3ef-ba7d1956bbda','22a90476-ec3a-4417-a3ef-ba7d1956bbda'];
const entry=(id,position,title)=>({id,position,translations:{zh:{title},en:{title:'same'}}});
const skills=entries=>contentFromRevision('skills',{entries});
const time='2026-11-28T09:15:00.014059+00:00';

test('stable UUID reorder stays distinct from a translated edit, addition, or deletion',()=>{
  const old=skills([entry(ids[0],0,'开发'),entry(ids[1],1,'分析')]);
  const current=skills([entry(ids[1],0,'分析'),entry(ids[0],1,'开发与测试')]);
  assert.deepEqual(compareHistory(old,current).map(({kind,item,locale})=>[kind,item,locale]),[
    ['moved',ids[0],undefined],['moved',ids[1],undefined],['changed',ids[0],'zh'],
  ]);
  assert.deepEqual(compareHistory(current,current),[]);
  assert.equal(compareHistory(old,skills([entry(ids[1],0,'分析')])).every(change=>change.kind==='removed'),true);
  assert.equal(compareHistory(skills([]),current).every(change=>change.kind==='added'),true);
  const long='一'.repeat(19_000);
  assert.equal(compareHistory(skills([entry(ids[0],0,'')]),skills([entry(ids[0],0,long)]))[0].after,long);
});

test('same file name under a different immutable version remains a visible change with no object locator',()=>{
  const file=(version)=>({slot:'pdf-en',name:'resume.pdf',version,path:'private/never-expose',nativeVersion:'private'});
  const old=contentFromRevision('files',[file(ids[0])]);
  const next=contentFromRevision('files',[file(ids[1])]);
  assert.deepEqual(old.files[0],{slot:'pdf-en',name:'resume.pdf',version:ids[0]});
  assert.equal(compareHistory(old,next)[0].kind,'file');
  assert.equal(compareHistory(next,contentFromRevision('files',[]))[0].after,undefined);
});

test('only scoped queries and canonical identifiers are accepted',()=>{
  assert.deepEqual(historyQuery('activity',new URLSearchParams('section=projects&action=save&from=2026-06-30')),{
    section:'projects',action:'save',from:'2026-06-30',
  });
  for(const query of ['site=foreign','actorEmail=a%40b.example','section=projects&section=profile','from=2026-02-30','through=2026-01-01&from=2026-01-02'])
    assert.throws(()=>historyQuery('activity',new URLSearchParams(query)),{status:400});
  for(const id of ['skills:0007','skills:0','file:5','skills:9007199254740992','skills:6/7'])
    assert.throws(()=>historyQuery('version',new URLSearchParams(),id),{status:400});
});

test('projection handles empty data, limits, sorting and rejects the wrong version',()=>{
  assert.deepEqual(parseHistoryPage({items:[],next:null},'activity'),{items:[],next:null});
  const good={id:'skills:2',section:'skills',at:time,number:2,kind:'revision'};
  assert.throws(()=>parseHistoryPage({items:[good,good],next:null},'versions'),{status:503});
  assert.throws(()=>parseHistoryPage({items:[{...good,at:'malformed'}],next:null},'versions'),{status:503});
  assert.throws(()=>parseVersionDetail({version:good,content:{entries:[]},current:null},'skills:3'),{status:503});
  const result=parseVersionDetail({version:{...good,actorEmail:'never'},content:{entries:[]},current:null},'skills:2');
  assert.equal(result.current,null);
  assert.equal('actorEmail' in result.version,false);
});


test('native acceptance checks the keyed project records group after locale method groups',()=>{
  const fixture=projectHistoryFixture();
  const current={entries:fixture.projectRows.at(-1)};
  const details=fixture.projectRows.map((entries,index)=>{
    const number=index+1;
    const version={id:'projects:'+number,section:'projects',kind:'revision',number,at:time};
    return parseVersionDetail({version,content:{entries},current},version.id);
  });
  const expected=details.map(({version})=>({at:version.at}));
  assert.equal(details[0].content.groups[0].key.startsWith('methods:'),true);
  assert.equal(details[0].content.groups[0].items.length,0);
  verifyProjectHistory(details,expected,fixture);
  const reordered=structuredClone(details);
  reordered[0].content.groups.find(group=>group.key==='records').items.reverse();
  assert.throws(()=>verifyProjectHistory(reordered,expected,fixture),{code:'ERR_ASSERTION'});
});

test('history date presets are inclusive Beijing calendar days across midnight and month boundaries',async()=>{
  const {historyDateRange,beijingDay,inBeijingDateRange,historyUtcEnvelope,BEIJING_TIME_ZONE,beijingZoneLabel}=await import('../lib/history/reading.ts');
  const now=new Date('2026-01-01T00:01:00Z');
  const custom={from:'2025-12-20',through:'2025-12-24'};
  assert.deepEqual(historyDateRange('week',custom,now),{from:'2025-12-26',through:'2026-01-01'});
  assert.deepEqual(historyDateRange('month',custom,now),{from:'2025-12-03',through:'2026-01-01'});
  assert.deepEqual(historyDateRange('all',custom,now),{from:'',through:''});
  assert.deepEqual(historyDateRange('custom',custom,now),custom);
  assert.equal(historyDateRange('week',custom,new Date('2025-12-31T15:59:59Z')).through,'2025-12-31');
  assert.equal(historyDateRange('week',custom,new Date('2025-12-31T16:00:00Z')).through,'2026-01-01');
  assert.equal(beijingDay('2026-12-25T15:59:59Z'),'2026-12-25');
  assert.equal(beijingDay('2026-12-25T16:00:00Z'),'2026-12-26');
  assert.equal(beijingDay('2026-12-26T00:00:00+08:00'),'2026-12-26');
  assert.deepEqual(historyDateRange('month',custom,new Date('2026-01-31T16:00:00Z')),{from:'2026-01-03',through:'2026-02-01'});
  const oneDay={from:'2026-12-26',through:'2026-12-26'};
  assert.deepEqual(historyUtcEnvelope(oneDay),{from:'2026-12-25',through:'2026-12-26'});
  assert.deepEqual(historyUtcEnvelope({from:'',through:''}),{from:'',through:''});
  assert.equal(inBeijingDateRange('2026-12-25T15:59:59Z',oneDay),false);
  assert.equal(inBeijingDateRange('2026-12-25T16:00:00Z',oneDay),true);
  assert.equal(inBeijingDateRange('2026-12-26T15:59:59Z',oneDay),true);
  assert.equal(inBeijingDateRange('2026-12-26T16:00:00Z',oneDay),false);
  assert.equal(BEIJING_TIME_ZONE,'Asia/Shanghai');assert.equal(beijingZoneLabel('zh'),'北京时间');
});

test('linked activity revisions stay in the event section and historical comparisons name their actual sources',async()=>{
  const {activityRevisionId,historicalOrder}=await import('../lib/history/reading.ts');
  const {exampleActivities,exampleDetails,exampleActivityBefore}=await import('../lib/history/examples.ts');
  const {sampleMedia}=await import('../lib/history/sample-media.ts');
  const event={id:'projects:2',action:'save',at:'2026-11-28T10:15:00Z',section:'projects',revision:2,versionId:'projects:2'};
  assert.equal(activityRevisionId(event,false),'projects:2');
  for(const versionId of ['files:2','projects:9','../versions',undefined])
    assert.equal(activityRevisionId({...event,versionId},false),null);
  assert.equal(activityRevisionId({...event,revision:undefined},false),null);
  const after={id:'projects:2',section:'projects',kind:'revision',number:2,at:event.at};
  const before={...after,id:'projects:1',number:1,at:'2026-11-27T10:15:00Z'};
  assert.deepEqual(historicalOrder(after,before),[before,after]);
  assert.deepEqual(historicalOrder(before,after),[before,after]);
  const tied={...before,at:after.at};
  assert.deepEqual(historicalOrder(after,tied),[after,tied]);
  for(const item of exampleActivities.filter(row=>row.versionId)){
    const target=exampleDetails.find(detail=>detail.version.id===item.versionId);
    const predecessor=exampleActivityBefore(item);
    assert.equal(target.version.at,item.at);
    assert.equal(predecessor.version.number+1,target.version.number);
    assert.equal(predecessor.version.section,target.version.section);
    assert.ok(compareHistory(predecessor.content,target.content).length);
    if(item.slot){
      const changes=compareHistory(predecessor.content,target.content);
      assert.deepEqual(changes.map(change=>[change.kind,change.field]),[['file',item.slot]]);
      const file=target.content.files.find(entry=>entry.slot===item.slot);
      assert.ok(sampleMedia(file)?.updated);
      assert.equal(sampleMedia({...file,name:'unrelated.pdf'}),undefined);
      assert.equal(sampleMedia({...file,slot:'avatar:other'}),undefined);
    }
  }
  const important=exampleDetails.filter(detail=>detail.version.kind==='named');
  assert.ok(important.every(detail=>detail.content.groups.some(group=>group.key==='experience')&&
    detail.content.files.some(file=>file.slot==='pdf-en')));
});

test('publication history only admits committed action identities and public snapshot fields on the candidate route',async()=>{
  const at='2026-11-28T12:00:00Z';
  const activity={id:'publication-event:4',at,section:'publication',action:'republish',revision:4,versionId:'publication:1'};
  const version={id:'publication:1',at,section:'publication',kind:'published',number:1};
  const content={zh:{name:'甲',introduction:'已发布',email:'filtered'},en:{name:'A',introduction:'Published'},file:'filtered'};
  const params=new URLSearchParams('section=publication&action=republish');
  assert.throws(()=>historyQuery('activity',params),{status:400});
  assert.deepEqual(historyQuery('activity',params,undefined,true),{section:'publication',action:'republish'});
  assert.throws(()=>historyQuery('activity',new URLSearchParams('include_publication=yes'),undefined,true),{status:400});
  assert.throws(()=>parseHistoryPage({items:[version],next:null},'versions'),{status:503});
  assert.throws(()=>parseHistoryPage({items:[{...activity,versionId:'projects:1'}],next:null},'activity',true),{status:503});
  assert.throws(()=>parseHistoryPage({items:[{...activity,action:'unpublish'}],next:null},'activity',true),{status:503});
  assert.throws(()=>parseHistoryPage({items:[{...activity,versionId:'publication:5'}],next:null},'activity',true),{status:503});
  assert.deepEqual(parseHistoryPage({items:[activity],next:null},'activity',true).items,[activity]);
  const detail=parseVersionDetail({version,content,current:null},'publication:1',true);
  assert.deepEqual(detail.content.fields.map(field=>field.value),['甲','已发布','A','Published']);
  assert.deepEqual(detail.content.files,[]);
  assert.throws(()=>parseVersionDetail({version,content,current:content},'publication:1',true),{status:503});
  const {activityRevisionId}=await import('../lib/history/reading.ts');
  assert.equal(activityRevisionId(activity,false),'publication:1');
});
