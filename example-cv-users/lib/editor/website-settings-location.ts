const settingsHash='website-settings';
const suffix='~'+settingsHash;
export const settingsOriginKey='exampleCvSettingsOrigin';

export function withSettingsHash(hash:string){
  return hash?hash+suffix:settingsHash;
}

export function withoutSettingsHash(hash:string){
  if(hash==='#'+settingsHash)return '';
  return hash.endsWith(suffix)?hash.slice(0,-suffix.length):hash;
}

export function hasSettingsHash(hash:string){return withoutSettingsHash(hash)!==hash;}

export function isSettingsOriginEntry(state:unknown){
  return !!state&&typeof state==='object'&&(state as Record<string,unknown>)[settingsOriginKey]===true;
}
