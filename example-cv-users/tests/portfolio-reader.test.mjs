import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {portfolioReader} from '../lib/assets/portfolio-reader.ts'
import {portfolioVariants} from '../lib/assets/portfolio-variants.node.mjs'
import {assetObjectKey} from '../lib/business/asset-protocol.mjs'
import {fixturePng} from './fixtures/private-assets.mjs'
const hash=data=>createHash('sha256').update(data).digest('hex')
test('render verified R2 bytes only for the selected version',async()=>{
 const site=randomUUID(),asset=randomUUID(),objectVersion=randomUUID()
 const key=assetObjectKey({site_id:site,asset_id:asset,object_version:objectVersion,mime_type:'image/png'})
 let version='opaque-v1',data=fixturePng
 const bucket={async get(k){
  assert.equal(k,key)
  return {key,size:data.length,httpMetadata:{contentType:'image/png'},version,body:new Blob([data]).stream()}
 }}
 const h=hash(JSON.stringify(['ecv-r2-object-pin/v1',key,version]))
 const nativeVersion=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join('-')
 const reader=portfolioReader(bucket,async q=>q.version===5?{
  siteId:site,assetId:asset,kind:'image',nativeVersion,objectVersion,size:fixturePng.length,sha256:hash(fixturePng)
 }:null)
 const make=portfolioVariants(reader)
 const cmd={site,asset,version:5,tier:'detail',slot:'project:'+randomUUID()}
 const a=await make(cmd)
 assert.equal(a.subarray(8,12).toString(),'WEBP')
 assert.notEqual(hash(a),hash(data))
 await assert.rejects(make({...cmd,version:6}),/PHOTO_UNAVAILABLE/)
 version='changed'
 await assert.rejects(make(cmd),/PHOTO_UNAVAILABLE/)
 version='opaque-v1'
 data=Buffer.from(fixturePng);data[80]^=1
 await assert.rejects(make(cmd))
})
