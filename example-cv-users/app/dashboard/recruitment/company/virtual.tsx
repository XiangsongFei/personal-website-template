'use client';
import {useState} from 'react';
import {useText} from '../../talent/shared';
import {CompanyEditor} from './index';

export function VirtualPublisher({scope,room}:{scope:string;room:{org:string;virtualPublisher?:boolean}}){
 const [open,setOpen]=useState(false);
 const t=useText();
 if(!room.virtualPublisher)return null;
 return open?<section>
   <p>{t('独立虚构网站，仅可使用演示资料。禁止真实招聘。','Standalone fictional website. Use sample material only. No recruiting.')}</p>
   <CompanyEditor org={room.org} scope={scope} writable virtual/>
 </section>:<button type="button" onClick={()=>setOpen(true)}>{t('编辑虚构测试官网','Edit fictional demo site')}</button>;
}
