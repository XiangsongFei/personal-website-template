// This preference selects a destination only. It cannot authorize a directory,
// create a role or substitute for the current signed module check.
export function personalChoice(params:URLSearchParams) {
  return params.getAll('personal').length===1 && params.get('personal')==='1';
}
const name='__Host-ecv-workspace';
export function preference(cookie:string,account:string){
  const matches=cookie.split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  if(matches.length!==1)return;
  for(const mode of ['enterprise','personal'] as const)
    if(matches[0]===name+'='+account+'.'+mode)return mode;
}
export function rememberWorkspace(account:string,mode:'personal'|'enterprise'){
  return name+'='+account+'.'+mode+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000';
}
export function companyLandingAllowed(input:{
  allowed:boolean; explicitPersonal:boolean; creating:boolean; member:boolean;
  previous?:'personal'|'enterprise'
}){
  if(!input.allowed||input.explicitPersonal||input.creating)return false;
  return input.previous?input.previous==='enterprise':input.member;
}
