// A local integration reference. Every instance is pinned to a generation.
// The generation and its approval must be held outside the restored store.
// Never mark a recovered generation ready until permissions are reconciled.
export function gatedVisitor(visitor, generation, current) {
 if(!Number.isSafeInteger(generation)||generation<1)throw Error('GENERATION')
 async function live() {
  const status=await current()
  return status?.generation===generation&&status?.ready===true
 }
 function closed(){return new Response(null,{status:404,headers:{'cache-control':'private, no-store','cdn-cache-control':'no-store'}})}
 return {
  async links(){
   if(!await live())return {}
   const list=await visitor.links()
   return await live()?list:{}
  },
  async serve(request){
   if(!await live())return closed()
   const result=await visitor.serve(request)
   if(await live())return result
   await result.body?.cancel()
   return closed()
  }
 }
}
