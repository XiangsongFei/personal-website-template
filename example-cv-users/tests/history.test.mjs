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
