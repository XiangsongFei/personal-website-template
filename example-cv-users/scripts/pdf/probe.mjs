// Emit a local, self-contained control and a font-only comparison. No customer input.
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {textSections} from '../../lib/editor/resume-text.ts';
import {sampleText} from '../s47/full-text.mjs';

const dir=process.argv[2];
if(!dir||process.argv.length!==3)throw Error('Specify a new local directory');
const siteId=randomUUID();
const sections=textSections.map(section=>({section,siteId,revision:1,content:sampleText(section)}));
const snapshot={siteId,sections,introduction:{siteId,state:'ready',revision:1,record:{
 id:randomUUID(),position:0,translations:{zh:'教育经历、工作经历、项目实践与职业发展。',en:'Synthetic print control.'}
}}};
const bundle=await build({entryPoints:['lib/editor/print/paper.ts'],bundle:true,write:false,
 platform:'browser',format:'iife',globalName:'Paper',target:'es2022'});
await mkdir(dir,{recursive:false});
const fixture=JSON.stringify(snapshot).replace(/</g,'\\u003c');
for(const variant of ['control','pingfang','latin','no-ligatures']){
 const html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>Example CV</title></head><body><script>
${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}
const variant="${variant}";
const snapshot=${fixture};
const lang=location.search.includes('en')?'en':'zh';
const sheet=new CSSStyleSheet();
sheet.replaceSync('@media print{.fixture-controls{display:none}}'+
 (variant==='pingfang'?'html[lang=zh-CN] .paper{font-family:"PingFang SC","Microsoft YaHei",Arial,sans-serif}':
 variant==='no-ligatures'?'html[lang=zh-CN] .paper{font-variant-ligatures:none;font-kerning:none}': variant==='latin'?'html[lang=en] .foot span:first-child{font-family:"Liberation Sans","DejaVu Sans",Arial,sans-serif}':''));

document.adoptedStyleSheets=[sheet];
Paper.renderPaper(document,snapshot,{language:lang,contacts:[],hidden:[]});
const expected={fixture:'ecv-print-synthetic-v1',variant,pages:[...document.querySelectorAll('.paper')].map(p=>p.innerText)};
const a=document.createElement('a');
a.className='fixture-controls';a.textContent='Download synthetic comparison text';
a.href=URL.createObjectURL(new Blob([JSON.stringify(expected)],{type:'application/json'}));
a.download=variant+'-'+lang+'.json';document.body.prepend(a);
</script></body></html>`;
 await writeFile(join(resolve(dir),variant+'.html'),html,{flag:'wx'});
}
