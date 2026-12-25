import {validSiteSlug} from '../site/model.ts';
import {ownerReleaseHost} from './owner-site-release-contract.ts';

// Only a server-confirmed address is eligible. This check grants no publication rights.
export function pilotOrigin(slug:unknown, verifiedHost:unknown):string|null {
  if(typeof slug!=='string'||!validSiteSlug(slug)||slug.startsWith('xn--'))return null;
  const host=slug+'.sites.example-cv.com';
  return host===verifiedHost&&ownerReleaseHost.test(host)?'https://'+host:null;
}
