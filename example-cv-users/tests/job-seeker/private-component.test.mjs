// In-memory TSX event harness, not a DOM or an authenticated browser test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as rules from '../../lib/matching/private-review.ts';

function fixture(){
 const file=readFileSync('app/dashboard/recruitment/private-comparison.tsx','utf8');
 const js=ts.transpileModule(file,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const events={},states=[],root={},make=(type,props)=>({type,props});
 let cursor=0,changed=false,mounted=false,reads=0;
 const doc={hidden:false,addEventListener:(k,f)=>events[k]=f};
 const modules={
  react:{useState(v){const n=cursor++;if(n>=states.length)states.push(v);return [states[n],x=>{states[n]=x;changed=true}]},useEffect(f){if(!mounted)f()}},
  'react/jsx-runtime':{jsx:make,jsxs:make,Fragment:'fragment'},
  '../../../lib/account/session-change':{watchAccountSession:f=>events.session=f},
  '../../../lib/matching/private-review':rules,
  '../../_components/workspace-draft':{useWorkspaceScope:()=>'demo',readWorkspaceSnapshot:scope=>{reads++;return {scope,draft:{skills:[{category:'tools',translations:{zh:{items:'Python'}}}]}}}},
  '../talent/shared':{useText:()=>zh=>zh}
 };
 new Function('require','exports','document','window',js)(key=>{assert.ok(Object.hasOwn(modules,key));return modules[key]},root,doc,doc);
 let jobs=['Python 必须','SQL 优先'];
 function render(){
  cursor=0;changed=false;
  const tree=root.PrivateComparison({scope:'demo',jobs,lang:'zh'});mounted=true;
  if(changed)return render();
  const all=[];
  function inspect(node){if(Array.isArray(node))node.forEach(inspect);else if(node?.props){all.push(node);inspect(node.props.children)}}
  inspect(tree);return all;
 }
 const get=tag=>render().filter(n=>n.type===tag).map(n=>n.props);
 const click=label=>get('button').find(b=>JSON.stringify(b.children).includes(label)).onClick();
 function start(){
  const prior=reads;
  get('input')[0].onChange({target:{checked:true}});
  assert.equal(reads,prior);assert.equal(get('article').length,0);
  click('读取本栏');assert.equal(reads,prior+1);
  assert.equal(get('textarea')[0].value,'Python');assert.equal(get('article').length,0);
  click('仅授权');assert.equal(get('article').length,jobs.length);
 }
 return {start,get,events,doc,click,replace(){jobs=['Java 必须']}};
}
for(const event of ['session','visibilitychange','pagehide','collapse','revoke','uncheck']){
 test('event harness clears excerpts and comparisons on '+event,()=>{
  const f=fixture();f.start();
  if(event==='collapse')f.get('details')[0].onToggle({currentTarget:{open:false}});
  else if(event==='revoke')f.click('撤销并清空');
  else if(event==='uncheck')f.get('input')[0].onChange({target:{checked:false}});
  else {f.doc.hidden=true;f.events[event]();}
  assert.equal(f.get('textarea').length,0);assert.equal(f.get('article').length,0);
  assert.ok(f.get('input').every(b=>!b.checked));
 });
}
test('changing job or evidence invalidates prior results, without automatic analysis',()=>{
 const f=fixture();f.start();
 f.replace();assert.equal(f.get('article').length,0);
 f.click('仅授权');assert.equal(f.get('article').length,1);
 f.get('textarea')[0].onChange({target:{value:'Java'}});
 assert.equal(f.get('article').length,0);
});

test('a scope change remounts the entire comparison without a session event',()=>{
 const file=readFileSync('app/dashboard/recruitment/compare-targets.tsx','utf8');
 const js=ts.transpileModule(file,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const mod={};
 // The outer component must be stateless. Only the keyed boundary owns hooks.
 const mock=key=>key==='react/jsx-runtime'?{jsx:(type,props,k)=>({type,props,key:k})}:
   key.endsWith('/model')?{labels:{skills:['工作技能','Skills']}}:{};
 new Function('require','exports',js)(mock,mod);
 const render=scope=>mod.CompareTargets({api:{scope,version:1,paused:false}});
 const a=render('first'),next=render('first'),b=render('second');
 assert.equal(typeof a.type,'function');
 assert.equal(a.type,b.type);
 assert.equal(a.key,next.key);
 assert.equal(a.key,'first');
 assert.equal(b.key,'second');
 assert.notEqual(a.key,b.key);
 assert.equal(b.props.api.scope,'second');
});
