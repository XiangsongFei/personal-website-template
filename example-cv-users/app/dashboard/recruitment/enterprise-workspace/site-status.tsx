'use client';
import {useEffect,useState} from 'react';
import {useText} from '../../talent/shared';

type Snapshot={
  version:number; publishedVersion:number|null; updated:number|null; assets:number;
  sections:{zh:number;en:number}; fields:number;
};

// A role-gated aggregate. Never load a second editor, private images, draft
// contents or the owner's personal workspace into the overview.
export function SiteStatus({scope,org,page=0}:{scope:string;org:string;page?:number}){
  const t=useText();
  const [snapshot,set]=useState<Snapshot|null>();
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    async function read(){
      const r=await fetch('/api/recruitment',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
        signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(9000)]),
        headers:{'Content-Type':'application/json','X-Company-Site':'v1','X-Workspace-Draft-Scope':scope},
        body:JSON.stringify({op:'companySite',action:'overview',org,page})});
      if(!r.ok)throw Error('UNAVAILABLE');
      const data=await r.json() as Snapshot;
      if(!Number.isSafeInteger(data.version)||!data.sections||!Number.isSafeInteger(data.fields))throw Error('INVALID');
      return data;
    }
    read().then(v=>{if(!ctrl.signal.aborted)set(v);},()=>{if(!ctrl.signal.aborted)set(null);});
    return ()=>ctrl.abort();
  },[scope,org,page,attempt]);
  if(snapshot===null)return <button type="button" className="dashboard-action" onClick={()=>{set(undefined);retry(x=>x+1);}}>{t('重新读取官网概览','Reload website summary')}</button>;
  if(!snapshot)return <p role="status">{t('正在读取官网版本…','Checking website version…')}</p>;
  const {version,publishedVersion,updated,assets,sections,fields}=snapshot;
  return <div data-site-summary={version}>
    <p>{version?t('企业草稿','Company draft')+' v'+version:t('尚无草稿，请先填写企业名片。','Start with your company name and tagline.')}
      {updated!==null&&<> · {t('最近更新','Last updated')} <time dateTime={new Date(updated).toISOString()}>{new Date(updated).toLocaleString()}</time></>}</p>
    <p>{publishedVersion===null?t('暂无发布记录','No current publication record'):t('发布记录','Publication record')+' v'+publishedVersion}
      {' · '}{assets?t('企业素材','Assets')+' '+assets:t('可在素材库添加品牌图片','Add brand images in Media')}</p>
    <p>{t('已填写字段','Fields filled')} · 中文 {sections.zh}/{fields} · English {sections.en}/{fields}</p>
  </div>;
}
