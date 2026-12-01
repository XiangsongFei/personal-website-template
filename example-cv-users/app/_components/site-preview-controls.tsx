'use client';

import {useId,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {
  customPreviewTheme, defaultPreviewAppearance, optionalPreviewSections, presetPreviewColors,
  previewChineseFonts,previewEnglishFonts,previewFonts,previewHeadingFonts,previewHex,
  previewLayouts, previewPalettes,type PreviewAppearance,
} from '../../lib/editor/preview-appearance';
import {
  fitPreviewScale, previewDimension, viewportPresets,type PreviewPreset,type PreviewSize,type PreviewZoom,
} from '../../lib/editor/preview-viewport';
import {previewSections} from '../../lib/editor/site-text';
import {useUiLocale} from './ui-locale';

type Translate=(zh:string,en:string)=>string;
const sizeLabel=({width,height}:PreviewSize)=>`${width} × ${height} px`;

export function PreviewChoice<T extends string>({label,value,values,names,onChange}:{
  label:string;value:T;values:readonly T[];names:Record<T,string>;onChange:(value:T)=>void;
}){
  return <label className="site-preview-choice"><span>{label}</span>
    <select className="site-preview-control" aria-label={label} value={value} onChange={event=>{
      const next=event.target.value as T;
      if(values.includes(next))onChange(next);
    }}>
      {values.map(option=><option key={option} value={option}>{names[option]}</option>)}
    </select>
  </label>;
}

function Dimension({label,value,onChange,text}:{
  label:string;value:number;onChange:(value:number)=>void;text:Translate;
}){
  const [input,setInput]=useState<string>();
  const [notice,setNotice]=useState('');
  const hint=useId();
  function confirm(){
    if(input===undefined)return;
    const next=previewDimension(input);
    setInput(undefined);
    if(next===undefined){
      setNotice(text('请输入整数，已保留原尺寸。','Enter a whole number. The previous size was kept.'));
      return;
    }
    setNotice(next!==Number(input)?text('已调整至允许范围。','Adjusted to the allowed range.'):'');
    onChange(next);
  }
  return <label className="site-preview-dimension">
    <span>{label}</span><input className="site-preview-control" inputMode="numeric" aria-label={label} value={input??String(value)}
      aria-describedby={notice?hint:undefined} onChange={event=>{setInput(event.target.value);setNotice('');}} onBlur={confirm}
      onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}/>
    {notice&&<span id={hint} className="site-preview-sr-only" role="status">{notice}</span>}
  </label>;
}

export function ViewportControls({size,preset,onSize,onPreset,text}:{
  size:PreviewSize;preset:PreviewPreset;onSize:(size:PreviewSize)=>void;onPreset:(preset:PreviewPreset)=>void;text:Translate;
}){
  return <>
    <PreviewChoice label={text('设备','Device')} value={preset} values={['desktop','laptop','tablet','mobile','custom']}
      names={{desktop:text('桌面','Desktop'),laptop:text('笔记本','Laptop'),tablet:text('平板','Tablet'),
        mobile:text('手机','Phone'),custom:text('自定义','Custom')}} onChange={onPreset}/>
    <div className="site-preview-dimensions" role="group" aria-label={text('视口尺寸（CSS px）','Viewport size (CSS px)')}>
      <Dimension label={text('宽度','Width')} value={size.width} onChange={width=>onSize({...size,width})} text={text}/>
      <span aria-hidden="true">×</span>
      <Dimension label={text('高度','Height')} value={size.height} onChange={height=>onSize({...size,height})} text={text}/>
      <span aria-hidden="true">px</span>
      <button type="button" className="site-preview-control site-preview-swap" aria-label={text('互换宽高','Swap width and height')}
        title={text('互换宽高','Swap width and height')} onClick={()=>onSize({
          width:size.height,height:size.width,
        })}>⇄</button>
    </div>
  </>;
}

export function PreviewCanvas({size,zoom,children,text}:{
  size:PreviewSize;zoom:PreviewZoom;children?:ReactNode;text:Translate;
}){
  const scroller=useRef<HTMLDivElement>(null);
  const [space,setSpace]=useState<PreviewSize>();
  useLayoutEffect(()=>{
    const node=scroller.current;
    if(!node)return;
    const measure=()=>{
      const width=Math.max(1,node.clientWidth-24),height=Math.max(1,node.clientHeight-24);
      setSpace(current=>current?.width===width&&current.height===height?current:{width,height});
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  const scale=zoom==='fit'?(space?fitPreviewScale(space,size):1):Number(zoom)/100;
  const factor=new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1}).format(scale);
  return <div className="site-preview-stage">
    <div className="site-preview-stage-meta" aria-label={text('画布尺寸和显示比例','Canvas size and scale')}>
      <span>{sizeLabel(size)}</span><span>{zoom==='fit'?text('适应窗口','Fit')+' · ':''}{factor}</span>
    </div>
    <div className="site-preview-scroll" ref={scroller}>
      <div className="site-preview-canvas">
        {children&&<div className="site-preview-frame" style={{width:size.width*scale,height:size.height*scale}}>
          <div className="site-preview-viewport-shell"
            style={{width:size.width,height:size.height,transform:`scale(${scale})`}}>{children}</div>
        </div>}
      </div>
    </div>
  </div>;
}

function ColorField({label,pickerLabel,value,onChange}:{
  label:string;pickerLabel:string;value:string;onChange:(value:string)=>void;
}){
  const [input,setInput]=useState<string>();
  return <div className="site-preview-color">
    <input type="color" value={value} aria-label={pickerLabel}
      onChange={event=>{setInput(undefined);const hex=previewHex(event.target.value);if(hex)onChange(hex);}}/>
    <label><span>{label}</span>
      <input className="site-preview-control" value={input??value} spellCheck={false} maxLength={8}
        aria-invalid={input!==undefined&&!previewHex(input)} onBlur={()=>setInput(undefined)}
        onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}
        onChange={event=>{
          const next=event.target.value;
          setInput(next);
          const hex=previewHex(next);
          if(hex)onChange(hex);
        }}/>
    </label>
  </div>;
}

function AppearanceOptions<T extends string>({label,values,names,active,onChange,sample}:{
  label:string;values:readonly T[];names:Record<T,string>;active:T;onChange:(value:T)=>void;sample?:(value:T)=>ReactNode;
}){
  const name=useId();
  return <fieldset className="site-preview-picker"><legend>{label}</legend><div className="site-preview-segments">
    {values.map(value=><label key={value}><input type="radio" name={name} value={value} checked={value===active} onChange={()=>onChange(value)}/>
      <span>{sample?.(value)}<span>{names[value]}</span></span>
    </label>)}
  </div></fieldset>;
}

export function PreviewAppearancePanel({appearance,onAppearance,published,text,showNotice=true}:{
  appearance:PreviewAppearance;onAppearance:(value:PreviewAppearance)=>void;published:boolean;text:Translate;showNotice?:boolean;
}){
  const {locale}=useUiLocale();
  const name=useId();
  const names={default:text('默认','Default'),evergreen:text('常青','Evergreen'),indigo:text('靛蓝','Indigo'),
    white:text('纯白','White'),custom:text('自定义','Custom')};
  const theme=customPreviewTheme(appearance.customColors);
  const changeColor=(key:'background'|'accent',value:string)=>onAppearance({
    ...appearance,customColors:{...appearance.customColors,[key]:value},
  });
  return <aside className="site-preview-appearance" aria-label={text('网站外观','Website appearance')}>
    {showNotice&&<p>{published?text('发布快照使用发布时的外观。','Published snapshots retain their published appearance.'):
      text('外观仅用于当前预览工作区。','Appearance applies only to this preview workspace.')}</p>}
    <fieldset className="site-preview-settings" disabled={published}>
      <fieldset className="site-preview-picker">
        <legend>{text('配色','Palette')}</legend>
        <div className="site-preview-palettes">
          {previewPalettes.map(value=>{
            const colors=value==='custom'?theme:presetPreviewColors[value];
            return <label className="site-preview-palette" key={value}>
              <input type="radio" name={name} value={value} checked={appearance.palette===value} onChange={()=>onAppearance({...appearance,palette:value})}/>
              <span><span className="site-preview-swatch" aria-hidden="true"
                style={{'--swatch-background':colors.background,'--swatch-accent':colors.accent} as CSSProperties}/>{names[value]}</span>
            </label>;
          })}
        </div>
        {appearance.palette==='custom'&&<div className="site-preview-custom-colors">
          <ColorField label={text('背景色 HEX','Background HEX')} pickerLabel={text('背景色选择器','Background color picker')}
            value={theme.background} onChange={value=>changeColor('background',value)}/>
          <ColorField label={text('强调色 HEX','Accent HEX')} pickerLabel={text('强调色选择器','Accent color picker')}
            value={theme.accent} onChange={value=>changeColor('accent',value)}/>
          {theme.corrected&&<p role="status">{text('强调色对比度不足，文字使用易读颜色。','Accent contrast is low. Text uses a readable color.')}</p>}
        </div>}
      </fieldset>
      <AppearanceOptions label={text('字体','Font')} values={previewFonts} active={appearance.font}
        names={{default:text('无衬线','Sans'),reading:text('阅读衬线','Serif'),custom:text('自定义','Custom')}}
        sample={value=><span className="site-preview-type-sample" data-font={value} aria-hidden="true">Aa</span>}
        onChange={font=>onAppearance({...appearance,font})}/>
      {appearance.font==='custom'&&<div className="site-preview-custom-fonts">
        <PreviewChoice label={text('中文正文','Chinese text')} value={appearance.customFonts.zh} values={previewChineseFonts}
          names={{system:text('系统无衬线','System sans-serif'),song:text('系统宋体','Song'),kai:text('系统楷体','Kai')}}
          onChange={zh=>onAppearance({...appearance,customFonts:{...appearance.customFonts,zh}})}/>
        <PreviewChoice label={text('英文正文','English text')} value={appearance.customFonts.en} values={previewEnglishFonts}
          names={{system:text('系统字体','System font'),arial:'Arial',georgia:'Georgia',times:'Times New Roman'}}
          onChange={en=>onAppearance({...appearance,customFonts:{...appearance.customFonts,en}})}/>
        <PreviewChoice label={text('姓名与标题','Name and headings')} value={appearance.customFonts.heading} values={previewHeadingFonts}
          names={{sans:text('无衬线','Sans-serif'),serif:text('衬线','Serif')}}
          onChange={heading=>onAppearance({...appearance,customFonts:{...appearance.customFonts,heading}})}/>
        <button type="button" className="site-preview-control site-preview-restore"
          onClick={()=>onAppearance({...appearance,font:'default',customFonts:defaultPreviewAppearance.customFonts})}>
          {text('恢复默认字体','Restore default fonts')}
        </button>
      </div>}
      <AppearanceOptions label={text('排版','Layout')} values={previewLayouts} active={appearance.layout}
        names={{default:text('标准','Standard'),compact:text('紧凑','Compact')}}
        onChange={layout=>onAppearance({...appearance,layout})}/>
      <fieldset className="site-preview-picker"><legend>{text('显示栏目','Visible sections')}</legend>
        <div className="site-preview-visibility">
          {optionalPreviewSections.map(section=><label key={section}><input type="checkbox" value={section} checked={!appearance.hidden.includes(section)}
            onChange={event=>onAppearance({...appearance,hidden:event.target.checked?appearance.hidden.filter(item=>item!==section):[...appearance.hidden,section]})}/>
            {previewSections[section][locale==='zh'?0:1]}</label>)}
        </div>
      </fieldset>
      <button type="button" className="site-preview-control site-preview-restore" onClick={()=>onAppearance(defaultPreviewAppearance)}>
        {text('恢复默认外观','Restore default appearance')}</button>
    </fieldset>
  </aside>;
}

export function presetSize(preset:PreviewPreset,current:PreviewSize){
  return preset==='custom'?current:viewportPresets[preset];
}
