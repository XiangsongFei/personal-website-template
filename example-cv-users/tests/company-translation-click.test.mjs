// Render the actual hook and its rendered button handlers with a tiny
// deterministic hook harness; no browser, backend, credential or transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import {createInlineRequests} from '../lib/ai/inline-requests.ts';
import {digestText,eligibleText,translationPair} from '../lib/company/translation-fields.ts';
import {explicitSource} from '../lib/company/translation-scope.ts';
import {emptyCompany} from '../lib/company/model.ts';
const transformed=transformSync(readFileSync(new URL('../app/dashboard/recruitment/company/translation.tsx',import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code;
function fixture(){
 const slots=[],effects=[];let cursor=0,dirty=false;
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
 const react={
  useState(value){const i=cursor++;if(!slots[i])slots[i]={value:typeof value==='function'?value():value};
   return [slots[i].value,v=>{const next=typeof v==='function'?v(slots[i].value):v;if(!Object.is(next,slots[i].value)){slots[i].value=next;dirty=true;}}];},
  useRef(value){const i=cursor++;return slots[i]??=( {current:value} );},
  useCallback(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))slots[i]={fn,deps};return slots[i].fn;},
  useLayoutEffect(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))effects.push(()=>{slots[i]?.cleanup?.();slots[i]={deps,cleanup:fn()};});}
 };
 const jsx=(type,props)=>({type,props});let accountChange;
 const imports={
  react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  '../../../../lib/account/session-change':{watchAccountSession:fn=>{accountChange=fn;return ()=>{};}},
  '../../../../lib/ai/inline-requests':{createInlineRequests},
  '../../../../lib/ai/review-gate':{needsTranslationReview:()=>false,translationSuggestionLabel:()=>'accept'},
  '../../../../lib/company/translation-fields':{digestText,eligibleText,translationPair},
  '../../../../lib/company/translation-scope':{explicitSource},
  './translation-batch':{TranslationBatch:'batch'},
  '../../../_components/local-file-dialog':{FileDialog:'dialog'},
  '../../talent/shared':{useText:()=> (_zh,en)=>en}
 };
 const mod={exports:{}};
 // The transformed code uses only the explicitly stubbed imports above.
 new Function('module','exports','require','window',transformed)(mod,mod.exports,k=>{assert.ok(Object.hasOwn(imports,k),k);return imports[k];},{confirm:()=>true});
 const saved=emptyCompany(),draft=emptyCompany();draft.zh.introduction='虚构花园有 2 条步道。';
 let live=draft,hook,context='one';
 const work=[],calls=[];
 const api=(cmd,signal)=>{calls.push({cmd,signal});const d=Promise.withResolvers();work.push(d);return d.promise;};
 function render(){for(let n=0;n<20;n++){dirty=false;cursor=0;hook=mod.exports.useCompanyTranslation({mode:'provider',epoch:1,sampleOnly:true},context,'en',api,saved,1,live,v=>{live=v;},'intro');while(effects.length)effects.shift()();if(!dirty)return hook;}throw Error('render loop');}
 const chip=(lang='zh')=>render().bind('introduction',null,lang).chip;
 const enable=()=>{const c=render().control.props.children[1];c.props.onClick();render();};
 const wait=async()=>{for(let i=0;i<100&&!work.length;i++)await new Promise(r=>setTimeout(r,5));assert.ok(work.length);};
 const success=()=>work[0].resolve({request:calls[0].cmd.request,mode:'provider',text:'The fictional garden has 2 paths.',notes:[]});
 const settle=()=>new Promise(r=>setTimeout(r,20));
 return {calls,work,chip,enable,wait,success,settle,render,accountChange:()=>{accountChange();render();},edit(text){live={...live,zh:{...live.zh,introduction:text}};render().edited('introduction',null,'zh',text);},context(c){context=c;render();}};
}
test('rapid double click before React commits is one reservation; disabled while pending, first response retained',async()=>{
 const f=fixture();f.enable();const a=f.chip();assert.equal(a.props.disabled,false);
 a.props.onClick();a.props.onClick();
 assert.equal(f.chip().props.disabled,true);
 await f.wait();assert.equal(f.calls.length,1);assert.equal(f.calls[0].signal.aborted,false);
 // Stale click handler while transport is active cannot interrupt it.
 a.props.onClick();assert.equal(f.calls[0].signal.aborted,false);
 f.success();await f.settle();
 assert.equal(f.render().bind('introduction',null,'en').suggestion,'The fictional garden has 2 paths.');
 assert.equal(f.calls.length,1);
});
test('failed response releases busy but freezes identical submitted source; stale click cannot resend',async()=>{
 const f=fixture();f.enable();const a=f.chip();a.props.onClick();await f.wait();
 f.work[0].reject(Error('unknown'));await f.settle();
 const next=f.chip();assert.equal(next.props.disabled,true);
 assert.match(next.props.children,/Already requested/);
 a.props.onClick();await f.settle();assert.equal(f.calls.length,1);
});
test('source edit invalidates pending suggestion and cancels transport, editing back does not resend',async()=>{
 const f=fixture();f.enable();f.chip().props.onClick();await f.wait();f.edit('其他文字');
 assert.equal(f.calls[0].signal.aborted,true);
 f.success();await f.settle();assert.equal(f.render().bind('introduction',null,'en').suggestion,undefined);
 f.edit('虚构花园有 2 条步道。');assert.equal(f.chip().props.disabled,true);assert.equal(f.calls.length,1);
});
test('clear before scheduled dispatch releases busy without reservation and allows explicit click',async()=>{
 const f=fixture();f.enable();f.chip().props.onClick();f.render().clear();
 await f.settle();assert.equal(f.calls.length,0);assert.equal(f.chip().props.disabled,false);
 f.chip().props.onClick();await f.wait();f.success();await f.settle();assert.equal(f.calls.length,1);
});

test('account change clears local attempt hints and disables old session; new session may explicitly request',async()=>{
 const f=fixture();f.enable();f.chip().props.onClick();await f.wait();
 f.work[0].reject(Error('unknown'));await f.settle();assert.equal(f.chip().props.disabled,true);
 f.accountChange();assert.equal(f.chip(),undefined);
 f.enable();assert.equal(f.chip().props.disabled,false);assert.equal(f.calls.length,1);
});
