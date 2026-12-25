// Independent, local-only bundle. This command does not configure a route.
import {build} from 'vite';
import {resolve} from 'node:path';

const rate=Number(process.env.S5_VISITOR_RATE_PER_MINUTE??120);
if(!Number.isSafeInteger(rate)||rate<1||rate>10000)throw Error('Invalid visitor requests per minute');
const outDir=resolve(process.env.S5_VISITOR_BUILD_DIR??'.runtime/s5-visitor');
await build({configFile:false,envDir:false,logLevel:'error',
  define:{__ECV_LIVE_ONLY__:'true',__S5_VISITOR_RPM__:String(rate)},
  build:{outDir,emptyOutDir:false,lib:{entry:resolve('scripts/s5/visitor.ts'),formats:['es'],fileName:()=> 'index.js'},
    target:'es2022',minify:true,sourcemap:false,rollupOptions:{external:[/^node:/],treeshake:{moduleSideEffects:false}}}});
