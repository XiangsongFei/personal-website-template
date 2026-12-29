import {build}from'esbuild';
import{writeFileSync,readFileSync}from'node:fs';
import {resolve} from 'node:path';
import assert from'node:assert/strict';
import {usageBook}from'../../lib/recruitment-review/usage.node.mjs';
const book=usageBook(':memory:',{
 membership:()=>({org:'synthetic-lab',actor:'demo-hr',role:'owner',active:true,verified:true,canDraft:true}),
 receipt:async k=>({...k,id:'demo-receipt',state:'completed',amount:12,final:true})
});
const trace=[];
function sample(state){
 const row=book.report('demo');
 trace.push({hold:row.team.outstanding,billed:row.team.settled,available:row.remaining,state});
}
try{
 book.open('demo',2,100);
 book.reserve({batch:'demo',request:'sample',task:'JD_GENERATE',version:'v1',content:'fictional job',hold:60});
 sample('待确认');book.unknown('demo','sample');sample('结果未知，继续保留');
 await book.reconcile('demo','sample');sample('最终回执已核实');
}finally{book.close();}
const [input,output]=process.argv.slice(2);
const records=JSON.parse(readFileSync(input)).filter(x=>x.sample).map(({model,task,result,source,status,http,schema})=>({model,task,result,source,status,http,schema}));
assert.equal(records.length,16);assert.ok(!/sk-proj-|Bearer |@|\/Users\//i.test(JSON.stringify(records)));
const pkg=await build({entryPoints:['examples/review/workspace.jsx'],bundle:true,platform:'browser',write:false,jsx:'automatic',outdir:'unused',
 alias:{'vinext/shims/navigation':resolve('examples/review/navigation.mjs')},define:{'process.env.NODE_ENV':'"production"'},loader:{'.woff2':'dataurl','.svg':'dataurl'}});
const js=pkg.outputFiles.find(f=>f.path.endsWith('.js')).text,css=pkg.outputFiles.find(f=>f.path.endsWith('.css')).text;
const style='.review-materials{padding-block:12px}.review-materials label{display:block;margin:8px 0}.review-materials fieldset{min-width:0}.review-materials input[type=checkbox]{width:18px;height:18px;vertical-align:middle}.review-materials pre,.review-materials del,.review-materials ins{display:block;overflow-wrap:anywhere;white-space:pre-wrap;font:inherit;padding:10px;background:#eff6ee}.review-materials del{background:#f6eee7}.review-materials textarea{width:100%;min-height:140px}.review-materials button{margin:6px 4px 6px 0}.review-materials h3{margin-block:16px 8px}.job-hub select{max-width:100%}';
writeFileSync(output,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'; script-src 'unsafe-inline';connect-src 'none';img-src data:;font-src data:"><title>Example CV · 招聘材料</title><style>${css}${style}</style><body><div id="root"></div><script type="application/json" id="trace">${JSON.stringify(trace)}</script><script type="application/json" id="records">${JSON.stringify(records).replaceAll('<','\\u003c')}</script><script>${js.replace(/<\/script/giu,'<\\/script')}</script></body></html>`);
