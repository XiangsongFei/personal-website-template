'use client'
import './exhibit-art.css'
import {useState} from 'react'
import {useUiLocale} from '../../_components/ui-locale'
import {workspaceScopeHeader} from '../../../lib/editor/introduction-dto'

type Slot={slot:string;kind:'logo'|'cover'|'product'|'case';zh?:string;en?:string;asset:string;handle:string|null;expiresAt:number|null}
type List={slots:Slot[];tip:string;until:number}
type Preview={thumb:string;approval:string;slot:string;until:number;asset:string;expected:string}
export function ExhibitArt({scope}:{scope:string}){
 const {locale}=useUiLocale()
 const t=(zh:string,en:string)=>locale==='zh'?zh:en
 const expiry=(ms:number)=>new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en-GB',{
  month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai',hourCycle:'h23'
 }).format(ms)+' '+t('北京时间','UTC+8')
 const [list,show]=useState<List>()
 const [preview,select]=useState<Preview>()
 const [message,say]=useState('')
 const [busy,lock]=useState(false)
 async function send(body:object){
  const r=await fetch('/api/recruitment',{method:'POST',redirect:'error',cache:'no-store',
   headers:{'Content-Type':'application/json',[workspaceScopeHeader]:scope,'X-Exhibit-Art':'v1'},body:JSON.stringify(body)})
  if(!r.ok)throw Error(String(r.status))
  return r.json()
 }
 async function run(action:'list'|'preview'|'publish'|'revoke',row?:Slot){
  if(busy)return
  if(action==='revoke'&&!window.confirm(t('撤回这张图的两个公开尺寸？','Withdraw both public sizes of this image?')))return
  if(action==='publish'&&!window.confirm(t('我确认在晴港虚构站单独展示此合成图，不授权其他图片。','I approve only this synthetic image for the fictional website.')))return
  lock(true);say('')
  try{
   if(action==='preview'&&row&&list){
    select(undefined)
    const req={action,slot:row.slot,asset:row.asset,expected:list.tip,until:Math.min(list.until,Date.now()+3600000)}
    const reply=await send(req) as {approval:string;thumb:string}
    select({...req,approval:reply.approval,thumb:reply.thumb})
    return
   }
   if(action==='publish'&&preview){
    const {approval,slot,asset,expected,until}=preview
    await send({action,approval,slot,asset,expected,until,confirmed:true,synthetic:true})
   }else if(action==='revoke'&&row&&list){
    await send({action,expected:list.tip,slot:row.slot,handle:row.handle,confirmed:true})
   }
   select(undefined)
   const updated=await send({action:'list'}) as List
   show(updated)
   if(action!=='list')say(t('已重新核对该图状态。','Image status rechecked.'))
  }catch(error){
   select(undefined);show(undefined)
   say(error instanceof Error&&error.message==='409'?t('版本已改变，请重新读取后再确认。','Version changed. Reload before confirming.'):
    t('图片许可不可用或操作未确认。请重新读取。','Image permission unavailable or unconfirmed. Reload to check.'))
  }finally{lock(false)}
 }
 const labels={logo:t('标志','Logo'),cover:t('封面','Cover'),product:t('产品','Product'),case:t('案例','Case study')}
 return <details className="career-panel ecv-exhibit-art">
  <summary>{t('晴港 · 合成图片许可','Fictional studio · Image permissions')}</summary>
  <p>{t('仅限 v9 的合成示例。每次只授权一张，最长一小时。不会更改正文或私人草稿。','Synthetic samples for v9 only. Approve one image at a time for up to one hour. Text and drafts stay unchanged.')}</p>
  <button disabled={busy} type="button" onClick={()=>void run('list')}>{t('读取图片许可','Load permissions')}</button>
  <p role="status">{message}</p>
  {list?.slots.map(row=><section key={row.slot}>
   <h3>{labels[row.kind]} {row[locale]||row.zh||row.en}</h3>
   {row.expiresAt&&<p>{t('展示至','Visible until')} {expiry(row.expiresAt)}</p>}
   <button disabled={busy} type="button" onClick={()=>void run('preview',row)}>{t('预览合成图','Preview sample')}</button>
   {row.handle&&<button disabled={busy} type="button" onClick={()=>void run('revoke',row)}>{t('撤回此图','Withdraw image')}</button>}
   {preview?.slot===row.slot&&<div>
    <picture><img width="280" style={{maxWidth:'100%'}} alt={labels[row.kind]} src={'data:image/png;base64,'+preview.thumb}/></picture>
    <p>{t('本次截止','Expires')} {expiry(preview.until)}</p>
    <button type="button" disabled={busy} onClick={()=>void run('publish')}>{t('单独确认展示','Confirm this image')}</button>
    <button type="button" disabled={busy} onClick={()=>select(undefined)}>{t('取消','Cancel')}</button>
   </div>}
  </section>)}
 </details>
}
