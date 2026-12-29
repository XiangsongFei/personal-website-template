import {fileURLToPath} from "node:url";
import {build} from 'esbuild';
import {readFile,writeFile} from 'node:fs/promises';
const file=name=>new URL(name,import.meta.url);
const result=await build({entryPoints:[fileURLToPath(file("demo.mjs"))],bundle:true,format:'iife',write:false});
const html=await readFile(file('demo.html'),'utf8');
await writeFile(process.argv[2]||'avatar.html',html.replace('<script type="module" src="./demo.mjs"></script>',()=>'<script>'+result.outputFiles[0].text+'</script>'));
