import {continueAt,creationQuery} from './creation.ts';

// The fragment selects a destination only. The server checks the account,
// current membership and stage before granting any workspace authority.
export function enterpriseEntry({hash,hostname,pathname}:Pick<Location,'hash'|'hostname'>&{pathname?:string}) {
  return pathname==='/login/enterprise'||pathname==='/login/enterprise/'||hash==='#enterprise'||hostname==='hr.example-cv.com';
}
export function accountStep(path:string,place:Pick<Location,'hash'|'hostname'|'search'>&{pathname?:string},locale?:string) {
  if(!enterpriseEntry(place))return continueAt(path,place.search);
  const lang=locale??creationQuery(place.search).get('lang');
  const dest=path==='/dashboard'?'/dashboard/enterprise':path;
  const query=lang==='en'||lang==='zh'?(dest.includes('?')?'&':'?')+'lang='+lang:'';
  return dest+query+(path==='/dashboard'?'':'#enterprise');
}
