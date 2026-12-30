import {printModel,type PrintOptions} from './model';
import {paperStyles} from './styles';

function append(parent:Node,...children:Node[]){
  for(const child of children)parent.appendChild(child);
}

const titles={
  zh:{introduction:'个人介绍',experience:'工作经历',projects:'项目经历',education:'教育经历',skills:'技能',awards:'荣誉',footer:'个人简历'},
  en:{introduction:'Profile',experience:'Experience',projects:'Projects',education:'Education',skills:'Skills',awards:'Awards',footer:'Résumé'},
};

// Render only into a dedicated preview document. Never replace the editor.
export function renderPaper(doc:Document,snapshot:unknown,options:PrintOptions,pictures?:import('./pictures').PrintPictures){
  function picture(slot:string,cls:string){
    const url=pictures?.get(slot);
    if(!url)return;
    const img=doc.createElement('img');img.className=cls;img.alt='';img.src=url;
    return img;
  }
  const model=printModel(snapshot,options);
  const t=titles[options.language];
  function el(tag:string,cls='',text=''){
    const node=doc.createElement(tag);node.className=cls;node.textContent=text;return node;
  }
  function link(href:string){
    const a=doc.createElement('a');
    a.textContent=href.replace(/^(mailto:|https?:\/\/)/,'');
    a.href=href;a.rel='noreferrer noopener';a.target='_blank';return a;
  }
  doc.documentElement.lang=options.language==='zh'?'zh-CN':'en';
  doc.title=t.footer;
  doc.head.replaceChildren(el('style','',paperStyles));
  const pages=el('main');pages.setAttribute('data-measuring','');doc.body.replaceChildren(pages);
  function sheet(){
    const paper=el('section','paper'),mast=el('div','mast');
    if(pages.childElementCount){
      mast.classList.add('cont');mast.textContent=model.name||t.footer;
    }else{
      const avatar=picture('avatar','print-avatar');
      if(avatar){mast.classList.add('with-avatar');append(mast,avatar);}
      append(mast,el('h2','',model.name||t.footer));
      if(model.addresses.length){
        const contacts=el('div','contacts');append(contacts,...model.addresses.map(link));append(mast,contacts);
      }
    }
    const content=el('div','content');
    // Reserve the final line height before measuring any entry.
    const foot=el('div','foot');
    append(foot,el('span','',t.footer),el('span','','1 / 1'));
    append(paper,mast,content,foot);const frame=el('div','sheet-frame');
    append(frame,paper);append(pages,frame);
    return content;
  }
  let content=sheet();
  const fits=()=>content.lastElementChild!.getBoundingClientRect().bottom<=content.getBoundingClientRect().bottom-5;
  let previous='';
  for(const row of model.rows){
    let unit=el('div','unit');
    unit.dataset.section=row.section;
    if(previous!==row.section)append(unit,el('h3','',t[row.section]));
    previous=row.section;
    const title=el('div','row');
    if(row.title||row.date){
      append(title,el('strong','',row.title),el('time','',row.date));append(unit,title);
    }
    if(row.meta)append(unit,el('div','meta',row.meta));
    const photo=row.pictureSlot?picture(row.pictureSlot,'print-project'):undefined;
    if(photo)append(unit,photo);
    if(row.body)append(unit,el('p','',row.body));
    if(row.href)append(unit,link(row.href));
    append(content,unit);
    if(!fits()&&content.childElementCount>1){
      const remaining=content.getBoundingClientRect().bottom-unit.getBoundingClientRect().top;
      if(unit.clientHeight<content.clientHeight+100||remaining<200){
        unit.remove();content=sheet();append(content,unit);
      }
    }
    if(fits())continue;
    // A single oversized entry may have a very long title or metadata too.
    // Preserve all text in reading order, and split only at grapheme boundaries.
    const source=[row.title,row.date,row.meta,row.body].filter(Boolean).join('\n');
    const heading=unit.querySelector('h3');
    unit.replaceChildren(...(heading?[heading]:[]),...(photo?[photo]:[]));
    let paragraph=el('p','',source);append(unit,paragraph);
    const parts=Array.from(new Intl.Segmenter(options.language).segment(source),part=>part.segment);
    let start=0;
    while(!fits()){
      let lo=start,hi=parts.length;
      while(lo<hi){
        const mid=Math.ceil((lo+hi)/2);
        paragraph.textContent=parts.slice(start,mid).join('');
        if(fits())lo=mid;else hi=mid-1;
      }
      if(lo===start)throw Error('PRINT_LAYOUT');
      let cut=lo;
      const floor=start+(lo-start)*0.86;
      while(cut>floor&&!/[\s。！？；，]/u.test(parts[cut-1]))cut--;
      if(cut<=floor)cut=lo;
      paragraph.textContent=parts.slice(start,cut).join('');
      start=cut;
      content=sheet();unit=el('div','unit');unit.dataset.section=row.section;
      paragraph=el('p','',parts.slice(start).join(''));append(unit,paragraph);append(content,unit);
    }
    if(row.href){
      const a=link(row.href);append(unit,a);
      if(!fits()){content=sheet();append(content,a);}
    }
  }
  const n=pages.childElementCount;
  pages.querySelectorAll('.foot').forEach((f,i)=>{f.lastElementChild!.textContent=(i+1)+' / '+n;});
  for(const box of pages.querySelectorAll<HTMLElement>('.content,.paper')){
    if(!box.clientHeight||box.scrollHeight>box.clientHeight||box.scrollWidth>box.clientWidth)throw Error('PRINT_LAYOUT');
  }
  pages.removeAttribute('data-measuring');
  return n;
}
