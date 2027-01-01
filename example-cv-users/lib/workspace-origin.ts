// Independent local profiles for the same Users build. No default activation.
// A host is fixed by the operator, never selected by a request header.
type Profile={USERS_APP_ORIGIN:string;ECV_WORKSPACE_PREVIEW?:string;ECV_CONTACT_EXCHANGE?:string};
export const origins={
  personal:'https://admin.example-cv.com',
  hr:'https://hr.example-cv.com',
  ops:'https://ops.example-cv.com',
} as const;
export function workspaceOrigin(env:Profile){
  const mode=env.ECV_WORKSPACE_PREVIEW;
  if(mode===undefined)return env.USERS_APP_ORIGIN===origins.personal;
  return (mode==='hr'||mode==='ops')&&env.USERS_APP_ORIGIN===origins[mode];
}
const accountPages=new Set(['/login','/account','/change-password','/register','/verify-email',
  '/forgot-password','/reset-password','/auth/callback']);
export function previewRoute(env:Profile,request:Request){
  const mode=env.ECV_WORKSPACE_PREVIEW;
  if(mode===undefined)return;
  const url=new URL(request.url);
  const deny=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
  if(!workspaceOrigin(env)||url.origin!==env.USERS_APP_ORIGIN)return deny();
  const target=mode==='hr'?'/dashboard/enterprise':'/dashboard/management';
  const path=url.pathname;
  const read=request.method==='GET'||request.method==='HEAD';
  // Only canonicalize bookmarks in this host's own workspace. The destination
  // performs the regular account, membership and permission checks.
  const landing=path==='/dashboard'||path==='/dashboard/';
  if(read&&(path==='/'||landing||path===target+'/')){
    const params=url.searchParams;
    const personal=landing&&params.getAll('personal').length===1&&params.get('personal')==='1'&&
      params.getAll('lang').length<=1&&Array.from(params.keys()).every(k=>k==='personal'||k==='lang');
    const lang=url.searchParams.get('lang');
    const location=personal?origins.personal+'/dashboard?personal=1'+(lang==='zh'||lang==='en'?'&lang='+lang:''):
      target+(lang==='zh'||lang==='en'?'?lang='+lang:'');
    return new Response(null,{status:303,headers:{Location:location,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  }
  if(read&&mode==='hr'&&path==='/login/enterprise')return;
  if(read&&(path===target||path.startsWith('/_next/static/')||accountPages.has(path)))return;
  // Only admit the exact enabled route. The business handler still resolves
  // origin, role, signed workspace scope and the current intent.
  if(mode==='hr'&&env.ECV_CONTACT_EXCHANGE==='confirmed-email-v1'&&
     path==='/api/contact-exchange'&&!url.search&&request.method==='POST')return;
  if(path==='/api/recruitment'||path.startsWith('/api/account/'))return;
  return deny();
}
