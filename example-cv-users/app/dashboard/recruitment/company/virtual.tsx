'use client';
import {useState} from 'react';
import {discard} from '../enterprise-workspace/model';
import {useText} from '../../talent/shared';
import {CompanyEditor} from './index';

export function VirtualPublisher({scope,room}:{scope:string;room:{org:string;virtualPublisher?:boolean}}){
 const [panel,open]=useState<'identity'|'media'|'versions'>();
 const t=useText();
 if(!room.virtualPublisher)return null;
 return panel?<section>
   <button type="button" onClick={()=>{if(discard(t))open(undefined)}}> <span aria-hidden="true">←</span> {t('企业概览' ,'Organization overview')}</button>
   <a href="#enterprise-assistants">{t('前往招聘 AI','Go to recruiting AI')}</a>
   <p>{t('独立虚构网站，仅可使用演示资料。禁止真实招聘。','Standalone fictional website. Use sample material only. No recruiting.')}</p>
   <CompanyEditor org={room.org} scope={scope} writable virtual initialPanel={panel}/>
 </section>:<>
   <button type="button" onClick={()=>open('identity')}>{t('编辑虚构测试官网','Edit fictional demo site')}</button>
   <button type="button" onClick={()=>open('media')}>{t('企业素材库','Company media')}</button>
   <button type="button" onClick={()=>open('versions')}>{t('版本与发布','Publishing history')}</button>
 </>;
}
