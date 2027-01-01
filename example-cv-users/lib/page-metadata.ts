import {hasSettingsHash} from './editor/website-settings-location';
const names:Record<string,readonly [string,string]>={
  '/login':['登录','Sign in'],
  '/login/enterprise':['企业登录','Enterprise sign in'],
  '/dashboard/enterprise':['企业工作台','Enterprise workspace'],
  '/register':['注册','Sign up'],
  '/verify-email':['验证邮箱','Verify email'],
  '/forgot-password':['找回密码','Forgot password'],
  '/reset-password':['重置密码','Reset password'],
  '/change-password':['修改密码','Change password'],
  '/account':['账户与安全','Account and security'],
  '/dashboard':['个人工作台','Personal Workspace'],
  '/dashboard/editor':['简历编辑','Résumé editor'],
  '/dashboard/website':['我的网站','My website'],
  '/dashboard/history':['历史记录','History'],
  '/dashboard/ai':['AI 助手','AI assistant'],
  '/dashboard/notifications':['站内消息','Notifications'],
  '/dashboard/recruitment':['求职中心','Job search'],
  '/dashboard/talent':['求职资料','Job profile'],
  '/dashboard/files':['我的文件','My files'],
  '/dashboard/shares':['简历分享','Résumé sharing'],
};
export function pageMetadata(path:string,lang:'zh'|'en',preview?:string,hash=''){
  const route=path.replace(/\/$/,'');
  if(!Object.hasOwn(names,route))return;
  if(route==='/dashboard/enterprise'||route==='/login/enterprise'||route==='/login'&&hash==='#enterprise'){
    const label=names[route==='/login'?'/login/enterprise':route];
    return {title:'EXAMPLE_CV | '+label[lang==='en'?1:0],
      description:lang==='en'?'Manage your company website, hiring and team on EXAMPLE_CV.':'在 EXAMPLE_CV 管理企业官网、招聘与团队。'};
  }
  const labels=hasSettingsHash(hash)||route==='/dashboard/editor'&&preview==='appearance'?
    ['网站设置','Website settings']:names[route];
  return {title:'EXAMPLE_CV | '+labels[lang==='en'?1:0],
    description:lang==='en'?'Manage your résumé and career on EXAMPLE_CV.':'在 EXAMPLE_CV 管理简历与职业发展。'};
}

// This host-only language hint is presentation data. It never participates in authentication.
export function titleLanguage(request:Request,url:URL){
  const lang=url.searchParams.get('lang');
  if(lang==='en'||lang==='zh')return lang;
  const hint=request.headers.get('cookie')?.match(/(?:^|;\s*)ecv-title=(zh|en)(?:;|$)/)?.[1];
  return hint==='en'?'en':'zh';
}

// Only the two public language codes may cross a document boundary.
// Keep tab choices local. Refresh the host hint on focus before navigation.
export function rememberTitleLanguage(language:'zh'|'en',explicit=false){
  try{
    window.sessionStorage.setItem('ecv-title',language);
  }catch{console.warn('Tab title preference unavailable');}
  if(explicit){
    const url=new URL(location.href);
    const landing=url.pathname==='/dashboard'||url.pathname==='/dashboard/';
    if((landing||url.searchParams.has('lang'))&&url.searchParams.get('lang')!==language){
      url.searchParams.set('lang',language);
      history.replaceState(history.state,'',url);
    }
  }
  if(!document.hidden){
    try{document.cookie='ecv-title='+language+'; Path=/; SameSite=Lax; Secure';}
    catch{console.warn('Title language hint unavailable');}
  }
}

export function currentTitleLanguage(fallback:'zh'|'en'){
  const lang=new URLSearchParams(location.search).get('lang');
  if(lang==='zh'||lang==='en'){
    rememberTitleLanguage(lang);
    return lang;
  }
  try{
    const tab=sessionStorage.getItem('ecv-title');
    if(tab==='zh'||tab==='en'){
      rememberTitleLanguage(tab);
      return tab;
    }
  }catch{console.warn('Tab title preference unavailable');}
  return fallback;
}
