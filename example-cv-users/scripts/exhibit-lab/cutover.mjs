import {readFileSync} from 'node:fs';
import {switchPlan} from './probe.mjs';
const [, ,filename,...extra]=process.argv;
let decision='HOLD';
try{
 if(filename&&!extra.length)decision=switchPlan(JSON.parse(readFileSync(filename,'utf8')));
}catch(error){console.error('Invalid local receipt',error.name)}
console.log(JSON.stringify({decision,allowSwitch:false}));
if(decision!=='MAC_REVIEW_ONLY')process.exitCode=2;
