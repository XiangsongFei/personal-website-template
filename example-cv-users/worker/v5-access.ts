// Static Assets' router does not propagate ctx.access. Verify the signed application
// assertion on every request, including assets. No cookies or identity headers as fallback.
import {createRemoteJWKSet,jwtVerify} from 'jose';
import type {BusinessVpc} from '../lib/v5-vpc.ts';

const issuers=new WeakMap<BusinessVpc,ReturnType<typeof createRemoteJWKSet>>();
export async function requireVpcOwner(pins:BusinessVpc,request:Request){
  const assertion=request.headers.get('Cf-Access-Jwt-Assertion');
  if(!assertion||assertion.length>16384||assertion.includes(','))throw Error('V5_ACCESS');
  let keys=issuers.get(pins);
  if(!keys){
    keys=createRemoteJWKSet(new URL('/cdn-cgi/access/certs',pins.accessIssuer),{timeoutDuration:3000});
    issuers.set(pins,keys);
  }
  const {payload}=await jwtVerify(assertion,keys,{
    issuer:pins.accessIssuer,audience:pins.aud,algorithms:['RS256'],
    requiredClaims:['exp','iat','sub','email','type']
  });
  if(payload.type!=='app'||!payload.sub||typeof payload.email!=='string'||!payload.email.trim()||
     typeof payload.iat!=='number'||!Number.isSafeInteger(payload.iat)||payload.iat>Math.floor(Date.now()/1000))throw Error('V5_ACCESS');
  const bytes=new TextEncoder().encode(payload.email.trim().toLowerCase());
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(actual!==pins.ownerHash)throw Error('V5_ACCESS');
}
