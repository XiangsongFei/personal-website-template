'use client';
import {useText} from '../../talent/shared';
import {CompanyEditor,companyGroups} from './index';

export function VirtualPublisher({scope,room,panel}:{scope:string;room:{org:string;virtualPublisher?:boolean};panel:keyof typeof companyGroups}){
 const t=useText();
 if(!room.virtualPublisher)return null;
 return <section id="enterprise-publishing">
   <a href="#enterprise-assistants">{t('前往招聘 AI','Go to recruiting AI')}</a>
   <p>{t('独立虚构网站，仅可使用演示资料。禁止真实招聘。','Standalone fictional website. Use sample material only. No recruiting.')}</p>
   <CompanyEditor key={panel} org={room.org} scope={scope} writable virtual initialPanel={panel}/>
 </section>;
}
