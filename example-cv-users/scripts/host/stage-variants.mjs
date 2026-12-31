// Build immutable variants offline from the exact exported synthetic kit.
import {createHash,randomUUID}from'node:crypto'
import {mkdirSync,readFileSync,writeFileSync}from'node:fs'
import {fileURLToPath}from'node:url'
import {join}from'node:path'
import {encodePinnedPhoto}from'../../lib/assets/portfolio-variants.node.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
export async function stage(folder,out){
 const source=JSON.parse(readFileSync(join(folder,'demo.json'),'utf8'))
 const {images}=source
 if(images.length!==11||new Set(images.map(x=>x.digest)).size!==11)throw Error('KIT')
 const manifest=randomUUID(),pins=[],objects=[]
 mkdirSync(out,{mode:0o700})
 for(const [i,item]of images.entries()){
  if(item.name!=='lan-study-'+i+'.png')throw Error('FILE')
  const bytes=readFileSync(join(folder,item.name))
  if(item.digest!==sha(bytes))throw Error('DIGEST')
  const kind=i===0?'avatar':'image'
  const pin={sha256:sha(bytes),kind,size:bytes.length}
  for(const tier of i===0?['thumb']:['thumb','detail']){
   const b=await encodePinnedPhoto({...pin,stream:new Blob([bytes]).stream()},kind,tier)
   const hash=sha(b)
   pin[tier]=hash
   writeFileSync(join(out,hash+'.webp'),b,{mode:0o600,flag:'wx'})
   objects.push({path:'ecv-synthetic-v1/'+manifest+'/'+hash+'.webp',hash,size:b.length,tier})
  }
  pins.push(pin)
 }
 const result={ECV_GALLERY_PINS:JSON.stringify(pins),ECV_GALLERY_MANIFEST:manifest,ECV_GALLERY_EPOCH:randomUUID(),objects}
 writeFileSync(join(out,'prepared.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600})
 return result
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const manifest=await stage(process.argv[2],process.argv[3])
 console.log(JSON.stringify({objects:manifest.objects.length,bytes:manifest.objects.reduce((a,b)=>a+b.size,0),writes:'local only'}))
}
