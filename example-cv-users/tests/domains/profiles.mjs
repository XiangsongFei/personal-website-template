// Isolated bindings only. Do not edit wrangler or add any routes.
export function profile(role){
  if(!['personal','hr','ops'].includes(role))throw Error('Unknown local profile');
  if(role==='personal')return {USERS_APP_ORIGIN:'https://admin.example-cv.com'};
  return {USERS_APP_ORIGIN:'https://'+role+'.example-cv.com',ECV_WORKSPACE_PREVIEW:role};
}
