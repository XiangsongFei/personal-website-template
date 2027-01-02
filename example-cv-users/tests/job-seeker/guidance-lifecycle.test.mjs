import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as guidance from '../../lib/matching/guidance.ts';
import * as model from '../../lib/matching/model.ts';

const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const file=readFileSync('app/dashboard/recruitment/personal-guidance.tsx','utf8');
 const js=ts.transpileModule(file,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const state=[],events={},root={},docs={hidden:false,addEventListener:(k,f)=>events[k]=f},win={...docs,confirm:()=>true};
 const sent=[],digest=defer(),reply=defer();
 const make=(type,props)=>({type,props});
 let cursor=0,mounted=false;
 const modules={
  react:{useState(v){const n=cursor++;if(n>=state.length)state.push(v);return [state[n],x=>{state[n]=x}]},useRef(v){const n=cursor++;if(n>=state.length)state.push({current:v});return state[n]},useEffect(f){if(!mounted)f()}},
  'react/jsx-runtime':{jsx:make,jsxs:make,Fragment:'fragment'},
  '../../../lib/account/session-change':{watchAccountSession:f=>events.session=f},
  '../../../lib/matching/guidance':{...guidance,evidenceDigest:()=>digest.promise},
  '../../../lib/matching/model':model,
  '../../_components/ui-locale':{useUiLocale:()=>({locale:'en'})},
  '../talent/shared':{useText:()=>((zh,en)=>en)}
 };
 async function transport(url,init){
  sent.push({url,...init});return reply.promise;
 }
 new Function('require','exports','document','window','fetch',js)(key=>{assert.ok(Object.hasOwn(modules,key));return modules[key]},root,docs,win,transport);
 const props={scope:'synthetic',spec:{...model.empty(),skills:['sql']},facts:{...model.empty(),skills:['sql']}};
 function render(){
  cursor=0;
  const wrapper=root.PersonalGuidance(props);
  const tree=wrapper.type(wrapper.props);mounted=true;
  const nodes=[];
  function inspect(node){if(Array.isArray(node))node.forEach(inspect);else if(node?.props){nodes.push(node);inspect(node.props.children)}}
  inspect(tree);return nodes;
 }
 const get=type=>render().filter(n=>n.type===type).map(n=>n.props);
 const show=()=>get('input')[0].onChange({target:{checked:true}});
 const click=()=>get('button')[0].onClick();
 const hide=()=>{docs.hidden=true;events.visibilitychange();docs.hidden=false;events.visibilitychange();};
 const cleared=()=>{assert.ok(get('input').every(x=>!x.checked));assert.ok(!get('div').some(x=>x['aria-label']==='Request preview'));};
 const locked=()=>get('fieldset')[0].disabled;
 const complete=()=>{const cmd=JSON.parse(sent[0].body);reply.resolve({ok:true,json:async()=>({request:cmd.request,digest:cmd.digest,steps:[{id:1,action:'EXAMPLE'}]})})};
 return {sent,digest,reply,get,show,click,hide,cleared,locked,complete,events};
}
test('idle background clears selection and permits a new explicit selection',()=>{
 const f=fixture();f.show();f.hide();f.cleared();assert.equal(f.locked(),false);
 f.show();assert.ok(f.get('input')[0].checked);assert.equal(f.sent.length,0);
});
test('waiting for local digest has not dispatched; background can safely return to idle',async()=>{
 const f=fixture();f.show();f.click();assert.ok(f.locked());
 f.hide();f.cleared();assert.equal(f.locked(),false);f.digest.resolve('digest');await tick();
 assert.equal(f.sent.length,0);f.show();assert.ok(f.get('input')[0].checked);
});
test('waiting after dispatch freezes ambiguous receipt, clears evidence and never retries',async()=>{
 const f=fixture();f.show();f.click();f.digest.resolve('digest');await tick();assert.equal(f.sent.length,1);
 f.hide();f.cleared();assert.ok(f.locked());assert.ok(f.sent[0].signal.aborted);
 f.complete();await tick();assert.ok(f.get('p').some(x=>x.role==='alert'));f.click();await tick();assert.equal(f.sent.length,1);
});
test('done background discards displayed result without falsely calling it unknown or re-sending',async()=>{
 const f=fixture();f.show();f.click();f.digest.resolve('digest');await tick();f.complete();await tick();
 assert.ok(f.get('strong').length);f.hide();f.cleared();assert.ok(f.locked());assert.equal(f.get('strong').length,0);
 assert.ok(!f.get('p').some(x=>x.role==='alert'));assert.ok(f.get('p').some(x=>x.role==='status'));
 f.click();await tick();assert.equal(f.sent.length,1);
});
test('unknown response remains blocked after clearing and returning',async()=>{
 const f=fixture();f.show();f.click();f.digest.resolve('digest');await tick();f.reply.reject(Error('synthetic timeout'));await tick();
 f.hide();f.cleared();assert.ok(f.locked());assert.ok(f.get('p').some(x=>x.role==='alert'));f.click();await tick();assert.equal(f.sent.length,1);
});
test('account notification clears even idle and blocks use of prior account props',()=>{
 const f=fixture();f.show();f.events.session();f.cleared();assert.ok(f.locked());assert.equal(f.sent.length,0);
});
