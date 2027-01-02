'use client';
import {useEffect,useRef,useState} from 'react';
import {FileDialog} from '../../../_components/local-file-dialog';
import {useText} from '../../talent/shared';
import {digestText,eligibleText} from '../../../../lib/company/translation-fields';
import {selection,place,choiceKey,chosenFields,type TranslationRange,type Selection} from '../../../../lib/company/translation-scope';
import type {Lang,CompanyDoc} from '../../../../lib/company/model';

type Offer={row:Selection;cmd:Record<string,unknown>;value:string;notes:string[]};
type Props={source:Lang;panel:string;saved:CompanyDoc;draft:CompanyDoc;version:number;epoch:number;
 mode:'provider'|'synthetic';cancel:()=>void;commit:(next:CompanyDoc)=>void;
 api:(cmd:Record<string,unknown>,signal:AbortSignal)=>Promise<unknown>};

export function TranslationBatch(p:Props){
 const t=useText();
 const [source,from]=useState(p.source),[range,scope]=useState<TranslationRange>('section');
 const [offers,show]=useState<Offer[]>([]),[note,report]=useState(''),[started,mark]=useState(false);
 const [busy,lock]=useState(false),[checked,pick]=useState<string[]>([]);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 const [keys,choose]=useState<string[]>([]);
 const candidates=selection(p.draft,p.saved,p.panel,source,range);
 const rows=p.mode==='provider'?chosenFields(candidates,keys):candidates;
 const target=source==='zh'?'en':'zh';
 const selected=offers.filter(o=>checked.includes(String(o.cmd.request)));
 async function process(adopt:boolean){
   if(active.current)return;
   const ctrl=new AbortController();active.current=ctrl;
   lock(true);mark(true);
   try{
     if(adopt){
       let next=p.draft;
       for(const {cmd,row,value} of selected){
         const suggestionDigest=await digestText(value);
         if(ctrl.signal.aborted)return;
         const receipt=await p.api({...cmd,action:'checkTranslation',suggestionDigest},ctrl.signal) as {verified?:string};
         if(receipt?.verified!==cmd.request)throw Error('STALE');
         next=place(next,row,source,value);
       }
       if(!ctrl.signal.aborted)p.commit(next);
       return;
     }
     for(const [i,row] of rows.entries()){
       const cmd={action:'suggestTranslation',request:crypto.randomUUID(),translationMode:p.mode,epoch:p.epoch,
         expected:p.version,field:row.field,item:row.item,source,target,text:row.text,
         sourceDigest:await digestText(row.before),targetDigest:await digestText('')};
       if(ctrl.signal.aborted)return;
       report(t('正在翻译','Translating')+' '+(i+1)+' / '+rows.length);
       const r=await p.api(cmd,ctrl.signal) as {request:string;mode:string;text:string;notes:string[]};
       if(ctrl.signal.aborted)return;
       if(r?.request!==cmd.request||r.mode!==p.mode||!eligibleText(r.text,row.field)||
          !Array.isArray(r.notes)||!r.notes.every(x=>typeof x==='string'))throw Error('INVALID');
       show(current=>[...current,{row,cmd,value:r.text,notes:r.notes}]);
     }
     report(t('请逐条核实原文和建议，采纳后仍需保存。','Review each suggestion. Save separately after accepting.'));
   }catch{
     if(!ctrl.signal.aborted)report(t('操作已停止，请核对草稿和用量。不会自动重试。','Stopped. Check draft and usage. No automatic retry.'));
   }finally{active.current=null;if(!ctrl.signal.aborted)lock(false);}
 }
 function close(){active.current?.abort();p.cancel();}
 return <FileDialog title={t('批量翻译','Translate multiple fields')} close={close} className="s412-ai-dialog">
   <fieldset disabled={started}>
    <label>{t('方向','Direction')}<select value={source} onChange={e=>{choose([]);from(e.target.value as Lang);}}>
      <option value="zh">中文 → English</option><option value="en">English → 中文</option></select></label>
    <label>{t('范围','Scope')}<select value={range} onChange={e=>{choose([]);scope(e.target.value as TranslationRange);}}>
      <option value="section">{t('当前栏目','Current section')}</option>
      <option value="page">{t('官网主页面文字','Main page text')}</option>
      <option value="site">{t('整站含已展示产品和案例','Website including visible products and cases')}</option></select></label>
   </fieldset>
   <p>{p.mode==='provider'?t('真实模型，最多调用次数','Live model, maximum calls'):t('模拟请求上限','Maximum simulated requests')} · {rows.length}</p>
   {!started&&<>
     <p>{t('只翻译目标为空的已关联字段。请先排除私人信息。已有译文、联系方式和团队资料不发送。','Check for private content. Only empty targets in saved fields qualify. Existing translations, contacts and team information are excluded.')}</p>
     {p.mode==='provider'?<>
       <button type="button" onClick={()=>choose(candidates.map(choiceKey))}>{t('全选本范围','Select all in scope')}</button>
       <button type="button" onClick={()=>choose([])}>{t('清空选择','Clear selection')}</button>
       {candidates.map(r=><p key={choiceKey(r)}><label>
         <input type="checkbox" checked={keys.includes(choiceKey(r))}
           onChange={e=>choose(e.target.checked?[...keys,choiceKey(r)]:keys.filter(k=>k!==choiceKey(r)))}/>
         <strong>{r.title}</strong> · {r.text}</label></p>)}
     </>:rows.map(r=><p key={(r.item??'')+r.field}><strong>{r.title}</strong> · {r.text}</p>)}
     <button type="button" disabled={!rows.length} onClick={()=>void process(false)}>{t('确认并开始翻译','Confirm and translate')}</button>
   </>}
   <p role="status">{note}</p>
   {offers.map(({cmd,row,value,notes})=><section key={String(cmd.request)}>
     <label><input type="checkbox" disabled={busy} checked={checked.includes(String(cmd.request))}
       onChange={e=>pick(e.target.checked?[...checked,String(cmd.request)]:checked.filter(k=>k!==cmd.request))}/>{row.title}</label>
     <p>{row.text}</p><p lang={target}>{value}</p>{notes.map((s,i)=><p key={i}>{s}</p>)}
   </section>)}
   <div className="s412-ai-actions">
     <button type="button" data-dialog-focus onClick={close}>{t('取消','Cancel')}</button>
     {started&&<button type="button" disabled={busy||!selected.length} onClick={()=>void process(true)}>{t('采纳选中建议','Accept selected suggestions')}</button>}
   </div>
 </FileDialog>;
}
