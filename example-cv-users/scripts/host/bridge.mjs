// Use a separate, un-routed Worker and client certificate for each role.
// No caller-provided URL, credentials or request headers reach the origin.
const routes={
 owner:['owner-choice','prepare','commit','reference','restore'],
 visitor:['visitor'],
 editor:['internal/materials']
}
export default {
 async fetch(req,env){
  const role=env.ROLE,base=env.PRIVATE_ORIGIN
  const prefix=role==='editor'?'https://editor.invalid/':'https://media.internal/'
  if(req.method!=='POST'||!Object.hasOwn(routes,role)||!routes[role].some(k=>req.url===prefix+k)||
    req.headers.has('cookie')||req.headers.has('authorization')||
    req.headers.get('content-type')?.split(';')[0]!=='application/json'||
    !/^https:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/u.test(base)||!env.TRANSPORT?.fetch)
   return new Response(null,{status:404})
  return env.TRANSPORT.fetch(base+'/'+role+'/'+req.url.slice(prefix.length),{
   method:'POST',headers:{'content-type':'application/json'},redirect:'manual',body:req.body,signal:req.signal
  })
 }
}
