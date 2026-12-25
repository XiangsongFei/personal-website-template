// Independent, local-only bundle. This command does not configure a route.
import {build} from 'vite';
import {resolve} from 'node:path';
await build({configFile:false,envDir:false,logLevel:'error',define:{__ECV_LIVE_ONLY__:'true'},
 build:{outDir:resolve('.runtime/s5-visitor'),lib:{entry:resolve('scripts/s5/visitor.ts'),formats:['es'],fileName:()=> 'index.js'},
 target:'es2022',minify:true,sourcemap:false,rollupOptions:{external:[/^node:/]}}});
