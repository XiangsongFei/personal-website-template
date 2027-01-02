// Local, read-only cross-check. Output is not an authorization or an RPC.
import {readFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
export function plan(a,b,expected){
 const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
 if(!a||!b||!expected||!Number.isSafeInteger(expected.minimum)||expected.minimum<1||
  !hash(a.scope)||!hash(a.tip)||a.scope!==expected.scope||!Number.isSafeInteger(a.seq)||a.seq<expected.minimum||
  a.version!==9||!Number.isSafeInteger(a.until)||a.until<=Date.now()||
  !['seq','tip','state','scope','version','until'].every(k=>a[k]===b[k])||
  !['held','live'].includes(a.state))return {decision:'HOLD',allowRestore:false}
 return {decision:a.state==='held'?'LIVE_RECHECK_REQUIRED':'HOLD_BEFORE_RESTORE',allowRestore:false,tip:a.tip,seq:a.seq}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const paths=process.argv.slice(2)
 try{
  const result=paths.length===3?plan(...paths.map(f=>JSON.parse(readFileSync(f,'utf8')))):plan()
  console.log(JSON.stringify(result))
  if(result.decision==='HOLD')process.exitCode=2
 }catch(error){
  console.error('HOLD',error.name)
  process.exitCode=2
 }
}
