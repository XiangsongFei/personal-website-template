// Optional local comparator. Always invoke the repository's existing generator
// and retain all of its variants. No application styles are changed.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder=process.argv[2];
if(!folder||process.argv.length!==3)throw Error('USE_NEW_SYNTHETIC_DIRECTORY');
execFileSync(process.execPath,[fileURLToPath(new URL('probe.mjs',import.meta.url)),folder],{stdio:'inherit'});
const source=await readFile(resolve(folder,'control.html'),'utf8');
const variant='const variant="control";';
const render='document.adoptedStyleSheets=[sheet];';
if([variant,render].some(key=>source.split(key).length!==2))throw Error('REVIEW_PROBE_VERSION');
const css='html[lang=zh-CN] .paper :is(h2,h3,.foot),html[lang=zh-CN] .mast.cont{letter-spacing:normal}';
const comparison=source.replace(variant,'const variant="tracking";').replace(render,
 'sheet.insertRule('+JSON.stringify(css)+',sheet.cssRules.length);\n'+render);
await writeFile(resolve(folder,'tracking.html'),comparison,{flag:'wx'});
