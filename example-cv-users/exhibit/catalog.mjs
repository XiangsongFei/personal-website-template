import {createHash}from'node:crypto'
import {artwork,catalog}from'./art.mjs'
import {deriveAuthorizedPNG}from'../lib/assets/private-derivatives.mjs'
export const byteHash=data=>createHash('sha256').update(data).digest('hex')
export async function pair(kind){
 const source=artwork(kind)
 const thumb=await deriveAuthorizedPNG(source,'thumb')
 const detail=await deriveAuthorizedPNG(source,'detail')
 return {asset:catalog[kind],original:byteHash(source),thumb,detail,small:byteHash(thumb),large:byteHash(detail)}
}
