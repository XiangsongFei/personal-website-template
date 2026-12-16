import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDraft} from '../lib/editor/draft.ts';
import {applyTextContent, emptyTextContent, textCommand, textCommandDigest, textContent, validateTextContent} from '../lib/editor/resume-text.ts';
import {readPendingText, recordPendingText, removePendingText, removePendingScope, retirePendingTextAtRevision} from '../lib/editor/pending-text.ts';
import {pendingTextScopes} from '../lib/editor/pending-text-storage.ts';
import {newFocus, newStatus} from '../lib/editor/contact.ts';
import {fillingGuide} from '../lib/editor/filling-guide.ts';
import {editBothTranslations, newEducation, changeEducationCategory, newProject, sharedUrlState} from '../lib/editor/records.ts';

const uuid=()=>crypto.randomUUID();
const scope='a'.repeat(64);
test('shared project and LinkedIn URLs preserve legacy pairs until an explicit edit',()=>{
  const addressA='https://example.invalid/a';
  const addressB='https://example.invalid/b';
  const shared='https://example.invalid/shared';
  for(const [zh,en] of [['',''],[addressA,addressA],[addressA,''],['',addressB],[addressA,addressB]]){
    assert.deepEqual(sharedUrlState(zh,en),{value:zh===en?zh:'',differs:zh!==en,zh,en});
    for(const [section,key] of [['projects','href'],['links','linkedInHref']]){
      const translations={zh:{[key]:zh},en:{[key]:en}};
      const project=newProject('local-'+uuid(),0);
      const draftWith=values=>section==='projects'
        ? {...emptyDraft,projects:[{...project,translations:{...values,en:{...values.en,title:'Unrelated edit'}}}]}
        : {...emptyDraft,links:{...emptyDraft.links,shared:{...emptyDraft.links.shared,githubLabel:'Unrelated edit'},translations:values}};
      const persisted=value=>{
        const content=textContent(section,draftWith(value));
        const loaded=applyTextContent(emptyDraft,section,content);
        return section==='projects'?loaded.projects[0].translations:loaded.links.translations;
      };
      const old=persisted(translations);
      assert.deepEqual([old.zh[key],old.en[key]],[zh,en]);
      for(const next of [shared,'']){
        const explicit=persisted(editBothTranslations(translations,{[key]:next}));
        assert.deepEqual([explicit.zh[key],explicit.en[key]],[next,next]);
      }
      assert.throws(()=>persisted(editBothTranslations(translations,{[key]:'https://user:password@example.invalid/'})));
      assert.deepEqual([translations.zh[key],translations.en[key]],[zh,en]);
    }
  }
});

test('an education category does not serialize its caption as the school name',()=>{
  for(const category of ['undergraduate','graduate','doctoral','summerSchool','custom']){
    const row=changeEducationCategory(newEducation('local-'+uuid(),0),category);
    const draft={...emptyDraft,education:[row]};
    assert.deepEqual(textContent('education',draft).entries[0].translations,{});
    const named={...row,translations:{zh:{title:'测试学校'},en:{title:'Example school'}}};
    const content=textContent('education',{...draft,education:[named]});
    assert.deepEqual(applyTextContent(emptyDraft,'education',content).education[0].translations,named.translations);
  }
});

test('profile and website shared and bilingual fields round-trip with explicit empty values',async()=>{
  const draft=structuredClone(emptyDraft);
  draft.profile.shared.footerName='Shared';
  draft.profile.translations.zh.name='示例甲';
  draft.profile.translations.en.name='Alpha';
  draft['site-text'].translations={zh:{educationLabel:'自定义',kaggleLabel:''},en:{educationLabel:'Custom'}};
  for(const section of ['profile','site-text']){
    const content=textContent(section,draft);
    assert.deepEqual(applyTextContent(emptyDraft,section,content)[section],draft[section]);
  }
  const command=textCommand({siteId:uuid(),section:'profile',requestId:uuid(),expectedRevision:0,content:textContent('profile',draft)});
  assert.match(await textCommandDigest(command),/^[a-f0-9]{64}$/);
  assert.notEqual(await textCommandDigest({...command,section:'site-text'}),await textCommandDigest(command));
});
test('contact preserves distinct ordered collections and excludes filling guide IDs',()=>{
  const draft=structuredClone(emptyDraft);
  const focus=newFocus('local-'+uuid(),0), status=newStatus('local-'+uuid(),0);
  draft.contact.focus=[{...focus,translations:{en:{title:'Focus'},zh:{detail:''}}}];
  draft.contact.status=[{...status,statusType:'study',translations:{zh:{title:'在读'}}}];
  const content=textContent('contact',draft);
  assert.deepEqual(applyTextContent(emptyDraft,'contact',content).contact,draft.contact);
  assert.deepEqual(emptyTextContent('contact'),{translations:{},focus:[],status:[]});
  assert.throws(()=>textContent('contact',fillingGuide),/INVALID_RESUME_TEXT/);
});
test('validator fails closed on added fields, unsafe URLs and key relocation',()=>{
  const links=structuredClone(emptyDraft.links);
  links.shared.email='alice@example.invalid';
  links.shared.github='https://github.com/alice';
  assert.deepEqual(validateTextContent('links',links),links);
  for(const value of ['javascript:alert(1)','https://somebody@abc.invalid','#contact']){
    assert.throws(()=>validateTextContent('links',{...links,shared:{...links.shared,github:value}}),/INVALID_RESUME_TEXT/);
  }
  assert.throws(()=>validateTextContent('site-text',{...emptyDraft['site-text'],assets:[]}),/INVALID_RESUME_TEXT/);
  assert.throws(()=>validateTextContent('profile',{...emptyDraft.profile,ownerId:uuid()}),/INVALID_RESUME_TEXT/);
});
function storage() {
  const entries=new Map();
  return {get length(){return entries.size;},key:i=>[...entries.keys()][i]??null,
    getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k),entries};
}
test('operation marker survives document lifecycle and permits original lookup only for its scope',()=>{
  const local=storage();
  const marker={siteId:uuid(),section:'links',expectedRevision:4,requestId:uuid(),digest:'b'.repeat(64)};
  assert.equal(recordPendingText(local,scope,marker),true);
  assert.equal(recordPendingText(local,scope,{...marker,requestId:uuid()}),false);
  assert.deepEqual(readPendingText(local,scope,'links'),marker);
  assert.equal(readPendingText(local,'b'.repeat(64),'links'),undefined);
  assert.doesNotMatch(JSON.stringify([...local.entries]),/cookie|token|email|content/i);
  removePendingText(local,scope,{...marker,digest:'c'.repeat(64)});
  assert.deepEqual(readPendingText(local,scope,'links'),marker);
  removePendingScope(local,scope);
  assert.equal(readPendingText(local,scope,'links'),undefined);
});

test('repeatable sections preserve ordered IDs, selected education category and scoped project methods',async()=>{
  const {
    newEducation,newExperience,newProject,newSkill,newAward,moveRecord,removeRecord,changeEducationCategory,skillCategory,
  }=await import('../lib/editor/records.ts');
  const draft=structuredClone(emptyDraft);
  const a=changeEducationCategory(newEducation('local-'+uuid(),0),'summerSchool');
  draft.education=[{...a,translations:{en:{title:'',courseDescription:'course'},zh:{program:'课程'}}}];
  const experience=(title,position)=>({...newExperience('local-'+uuid(),position),translations:{en:{title}}});
  draft.experience=[experience('A',0),experience('B',1),experience('C',2)];
  draft.experience=removeRecord(moveRecord(draft.experience,draft.experience[2].clientId,-1),draft.experience[0].clientId);
  const project=newProject('local-'+uuid(),0);
  draft.projects=[{...project,translations:{zh:{title:'项目'},en:{href:'https://example.invalid/project'}},
    methods:{zh:[{clientId:'local-'+uuid(),position:0,value:'方法'}],en:[{clientId:'local-'+uuid(),position:0,value:''}]}}];
  draft.skills=[{...newSkill('local-'+uuid(),0),category:'analytics',translations:{en:{items:'SQL'}}}];
  draft.awards=[{...newAward('local-'+uuid(),0),translations:{zh:{name:'奖项',year:'2026'},en:{name:'Award',year:''}}}];

  const restored=draft;
  let baseline=emptyDraft;
  for(const section of ['education','experience','projects','skills','awards']) {
    const wire=textContent(section,draft);
    baseline=applyTextContent(baseline,section,wire);
    assert.deepEqual(textContent(section,baseline),wire);
    assert.throws(()=>textContent(section,fillingGuide),/INVALID_RESUME_TEXT/);
  }
  assert.equal(baseline.education[0].persistedCategory,'summerSchool');
  assert.equal(baseline.education[0].translations.en.title,'');
  assert.deepEqual(baseline.experience.map(row=>row.translations.en.title),['C','B']);
  assert.deepEqual(baseline.projects,restored.projects);
  assert.equal(skillCategory(baseline.skills[0]),'analytics');
  assert.deepEqual(baseline.awards,restored.awards);

  const bad=structuredClone(textContent('projects',draft));
  bad.entries[0].methods.en[0].id=bad.entries[0].methods.zh[0].id;
  assert.throws(()=>validateTextContent('projects',bad),/INVALID_RESUME_TEXT/);
  const misplaced=structuredClone(textContent('experience',draft));
  misplaced.entries[0].position=1;
  assert.throws(()=>validateTextContent('experience',misplaced),/INVALID_RESUME_TEXT/);
});

test('clearing one receipt never removes another tab’s pending request',()=>{
  const local=storage();
  const a={siteId:uuid(),section:'links',expectedRevision:2,requestId:uuid(),digest:'a'.repeat(64)};
  const b={...a,requestId:uuid(),digest:'b'.repeat(64)};
  assert.ok(recordPendingText(local,scope,a));
  // Two tabs can both pass the initial check. Simulate the second tab journaling after it.
  local.setItem('ecv:pending-text:v1:'+scope+':links:'+b.requestId,JSON.stringify(b));
  removePendingText(local,scope,a);
  assert.deepEqual(readPendingText(local,scope,'links'),b);
});

test('a damaged local save marker does not hide another original request',()=>{
  const local=storage();
  const stem='ecv:pending-text:v1:'+scope+':links:';
  const pending={siteId:uuid(),section:'links',expectedRevision:8,requestId:uuid(),digest:'a'.repeat(64)};
  const damagedKey=stem+uuid();
  local.setItem(damagedKey,'{');
  local.setItem(stem+uuid(),JSON.stringify({...pending,digest:'invalid'}));
  local.setItem(stem+uuid(),JSON.stringify(pending));
  local.setItem(stem+pending.requestId,JSON.stringify(pending));

  assert.deepEqual(readPendingText(local,scope,'links'),pending);
  assert.equal(recordPendingText(local,scope,{...pending,requestId:uuid()}),false);
  assert.equal(readPendingText(local,scope,'profile'),undefined);
  assert.equal(local.getItem(damagedKey),'{');
});

test('a confirmed restore retires only same-site save keys at its exact prior section revision',()=>{
  const local=storage(),siteId=uuid(),otherScope='f'.repeat(64);
  const atRestore={siteId,section:'links',expectedRevision:20,requestId:uuid(),digest:'a'.repeat(64)};
  const competing={...atRestore,requestId:uuid()};
  const retained=[
    [scope,{...atRestore,expectedRevision:19,requestId:uuid()}],
    [scope,{...atRestore,expectedRevision:21,requestId:uuid()}],
    [scope,{...atRestore,siteId:uuid(),requestId:uuid()}],
    [scope,{...atRestore,section:'introduction',requestId:uuid()}],
    [otherScope,{...atRestore,requestId:uuid()}],
  ];
  for(const [keyScope,marker] of [[scope,atRestore],[scope,competing],...retained])
    local.setItem('ecv:pending-text:v1:'+keyScope+':'+marker.section+':'+marker.requestId,JSON.stringify(marker));
  retirePendingTextAtRevision(local,scope,'links',siteId,20);
  assert.deepEqual([...local.entries.values()].map(JSON.parse),retained.map(([,marker])=>marker));
});

test('confirmed account changes retire previous scopes and retain a concurrent new Session marker',()=>{
  const local=storage(),nextScope='b'.repeat(64);
  const old={siteId:uuid(),section:'links',expectedRevision:5,requestId:uuid(),digest:'c'.repeat(64)};
  const newer={...old,siteId:uuid(),requestId:uuid()};
  assert.ok(recordPendingText(local,scope,old));
  local.setItem('unrelated-setting','keep');
  const previousScopes=pendingTextScopes(local);
  assert.deepEqual([...previousScopes],[scope]);

  assert.ok(recordPendingText(local,nextScope,newer));
  assert.ok(recordPendingText(local,scope,{...old,section:'profile',requestId:uuid()}));
  for(const previous of previousScopes)removePendingScope(local,previous);
  assert.equal(readPendingText(local,scope,'links'),undefined);
  assert.equal(readPendingText(local,scope,'profile'),undefined);
  assert.deepEqual(readPendingText(local,nextScope,'links'),newer);
  assert.equal(local.getItem('unrelated-setting'),'keep');
});

test('failed pending marker readback does not strand an unsent save or erase another reservation',()=>{
  for(const section of ['introduction','profile']){
    const marker={siteId:uuid(),section,expectedRevision:1,requestId:uuid(),digest:'a'.repeat(64)};
    const local=storage();
    const read=local.getItem;
    let interrupt=true;
    local.getItem=k=>{
      if(interrupt&&read(k)!==null){interrupt=false;throw Error('STORAGE_READ_FAILED');}
      return read(k);
    };
    assert.equal(recordPendingText(local,scope,marker),false);
    assert.equal(readPendingText(local,scope,section),undefined);
    const other={...marker,requestId:uuid()};
    assert.equal(recordPendingText(local,scope,other),true);
    assert.equal(recordPendingText(local,scope,marker),false);
    assert.deepEqual(readPendingText(local,scope,section),other);
  }
});
