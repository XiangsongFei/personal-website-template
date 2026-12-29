import {build}from'esbuild';
import {writeFileSync}from'node:fs';
import {fileURLToPath}from'node:url';
const out=await build({entryPoints:[fileURLToPath(new URL('./preview.mjs',import.meta.url))],bundle:true,platform:'browser',format:'iife',write:false});
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';connect-src 'none'">
<title>Example CV · 岗位分栏</title><style>*{box-sizing:border-box}body{font:16px/1.6 system-ui;color:#153f32;background:#f7f6ef;margin:4vh auto;padding:0 5%;max-width:1100px}button,textarea{background:white;padding:10px;font:inherit;border:1px solid #abc2b8;color:inherit;border-radius:6px;max-width:100%}textarea{width:100%;min-height:150px}button{cursor:pointer}#run{background:#145342;color:white}#columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:16px}article{padding:14px;background:#fff;border-radius:9px;min-width:0}article button{display:block;overflow-wrap:anywhere;text-align:left;width:100%;margin-bottom:6px}h1{font-size:25px}h2{font-size:17px;margin:0 0 8px}p{overflow-wrap:anywhere}details{margin:18px 0}</style>
<strong>EXAMPLE_CV / 岗位助手</strong><h1>按出处整理岗位信息</h1>
<p>只输入虚构岗位。离线规则，不请求模型、不保存。点击条目定位原文，组合条件请逐项复核。</p>
<textarea id="source" aria-label="岗位原文" maxlength="12000">数据分析师。要求掌握 Python 和 SQL。Tableau 或 Power BI 至少掌握一种。每周整理业务报表。CFA is optional. 不要求金融实习经验。薪资未说明。</textarea>
<button id="run">按原文分栏</button> <button id="reset">清空</button>
<details open><summary>来源与逻辑提示</summary><div id="notes"></div></details>
<main id="columns"></main><script>${out.outputFiles[0].text.replace(/<\/script/giu,'<\\/script')}</script></html>`;
writeFileSync(process.argv[2]||'lanes.html',html);
