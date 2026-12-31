// The HTTPS service requires issued client certificates in addition to TLS.
// Never expose the raw service methods as ordinary HTTP endpoints.
import {createServer} from 'node:https'
import {readFileSync} from 'node:fs'
import {once} from 'node:events'
const limits={owner:1150000,visitor:16384,editor:65536}
export async function listen(config,handlers){
 const {tls,host='127.0.0.1',port}=config
 const roles=new Map()
 for(const [role,hash]of Object.entries(tls.clients)){
  if(!Object.hasOwn(limits,role)||!handlers[role]||!/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(hash)||roles.has(hash))
   throw Error('CLIENT_CONFIG')
  roles.set(hash,role)
 }
 if(!roles.size||!Number.isInteger(port)||port<0||port>65535)throw Error('SERVER_CONFIG')
 const server=createServer({
  key:readFileSync(tls.key),cert:readFileSync(tls.cert),ca:readFileSync(tls.ca),
  minVersion:'TLSv1.2',requestCert:true,rejectUnauthorized:true,requestTimeout:18000,headersTimeout:10000
 },async(req,res)=>{
  const close=status=>{res.writeHead(status,{'cache-control':'no-store'});res.end()}
  try{
   const role=roles.get(req.socket.getPeerCertificate().fingerprint256)
   if(!req.socket.authorized||!role||req.method!=='POST'||req.headers['content-type']!=='application/json'||
     !req.url.startsWith('/'+role+'/')||req.headers.authorization||req.headers.cookie)return close(404)
   const path=req.url.slice(role.length+2)
   if(!/^[a-z-]+(?:\/[a-z-]+)?$/u.test(path))return close(404)
   const chunks=[];let size=0
   for await(const chunk of req){
    size+=chunk.length
    if(size>limits[role])return close(413)
    chunks.push(chunk)
   }
   const base=role==='editor'?'https://editor.invalid/':'https://media.internal/'
   const input=new Request(base+path,{method:'POST',headers:{'content-type':'application/json'},body:Buffer.concat(chunks)})
   const reply=await handlers[role](input)
   const bytes=Buffer.from(await reply.arrayBuffer())
   res.writeHead(reply.status,{'content-type':reply.headers.get('content-type')??'application/octet-stream',
    'content-length':bytes.length,'cache-control':'private, no-store','cdn-cache-control':'no-store','x-content-type-options':'nosniff'})
   res.end(bytes)
  }catch(error){
   console.warn('Internal binding stopped',error.name)
   if(!res.headersSent)close(503)
   else res.destroy()
  }
 })
 server.listen(port,host)
 await once(server,'listening')
 return server
}
