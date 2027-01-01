// Never deploy this client. Miniflare runs it on 127.0.0.1 only.
// Node awaits an asynchronous fetch, not a synchronous boundary to a named RPC.
export default {
 async fetch(request,env){
  if(request.url!=='http://127.0.0.1/once'||request.method!=='POST'||
    request.headers.get('X-Run')!==env.RUN)return new Response(null,{status:404})
  const value=await request.text()
  if(value!==env.CHALLENGE)return new Response(null,{status:400})
  // The client runs one request in one local Worker. There is no retry loop.
  if(used)return new Response(null,{status:409})
  used=true
  const result=await env.LAB[env.METHOD](value)
  return Response.json(result,{headers:{'Cache-Control':'no-store'}})
 }
}
let used=false
