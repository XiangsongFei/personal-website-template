import {terms} from '#job-source/matching/model';
import {parseRequirements} from '#job-source/matching/parser';
import {vocabularyFor} from '#job-source/recruitment/search';
import {fact,fields,labels,type Field,type JobInput,type Requirement,type Strength} from '#job-source/recruitment-ai/contract';

const extra=['Tableau','Power BI','R','Git','Pandas','Spark','Figma','Looker','A/B testing','AWS','Google Analytics','GA4','Google Analytics 4','Looker Studio','BigQuery',
 'Canva','Notion','Jira','Power Query','FigJam','ProtoPie','FastAPI','pytest','Playwright','BPMN',
 'PostgreSQL','Postgres','Redis','MySQL','SQLite','Docker','Kubernetes','K8s','Jupyter','JavaScript',
 'TensorFlow','PyTorch','NumPy','dbt','Vue.js','Vue','Java','英语','英文','English','Mandarin','日语','Japanese',
 '数据清洗','data cleaning','差异分析','variance analysis','需求分析','requirements analysis',
 '无障碍交互','accessible interaction','可用性研究','usability research','事务设计','transaction design',
 '本地化策划','localisation planning','localization planning','流程建模','process modelling','process modeling',
 '批处理设计','batch processing','培训运营','training coordination','活动执行','event operations','内容策划','content planning'];
const dictionary=[...Object.entries(vocabularyFor('skills')).flatMap(([code,names])=>
  names.map(name=>({code,name}))),...extra.map(name=>({code:'',name}))];
const aliases=new Map(dictionary.map(x=>[x.name.toLowerCase(),x.code]));
for(const [code,words] of Object.entries({
  sql:['结构化查询语言','Structured Query Language','SQL 查询','SQL queries'],
  excel:['微软表格','Microsoft Excel','MS Excel'],python:['Python 3','Python3','Python 语言'],
  typescript:['Type Script','TypeScript'],node:['Node JS','NodeJS'],cpp:['C Plus Plus','C＋＋'],
  analysis:['数据分析','Data analytics','Data analysis'],react:['React JS','React.js'],
})){
 if(Object.hasOwn(vocabularyFor('skills'),code))for(const word of words)aliases.set(word.toLowerCase(),code);
}
const tokens=Array.from(aliases.keys()).sort((a,b)=>b.length-a.length)
  .map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
const skillPattern=new RegExp('(?<![a-z0-9_])(?:'+tokens+')(?![a-z0-9_])','giu');

export function tagged(text:string):{field:Field;text:string}|undefined{
  const m=text.match(/^([^·：:]{1,36})\s*[·：:]\s*(.+)$/u);
  if(!m)return;
  const key=m[1].trim().toLowerCase().replace(/[-_]+/g,' ').split(/\s+\/\s+/).at(-1)!;
  if(/^(?:必选|必需|必备|必须|必会|基础|基本|硬门槛|硬要求|硬性)(?:技能|条件|要求)?$|^(?:essential|core|required|mandatory|must have)(?: skills| qualifications| requirements)?$/u.test(key))
    return {field:'required',text:m[2].trim()};
  if(/^(?:加分项|加分技能|可选|优先条件|优先技能|可选技能|优先|nice to have|bonus|optional|desirable|preferred (?:skills|qualifications|requirements))$/u.test(key))
    return {field:'preferred',text:m[2].trim()};
  const short:Record<string,Field>={'岗位':'title','职位':'title',role:'title',position:'title','职责':'duties',responsibility:'duties',
    '必需':'required','必备':'required','必须':'required',required:'required','加分':'preferred',preferred:'preferred',
    '学历':'experience','工作年限':'experience','工作类型':'type','意向工作地':'location','工作技能':'skills','要求':'required','资格要求':'required','education':'experience','work type':'type','preferred locations':'location','工作方式':'mode','work mode':'mode','薪酬':'salary',pay:'salary','地点':'location'};
  const field=Object.hasOwn(short,key)?short[key]:fields.find(k=>k!=='jd'&&labels[k].some(label=>label.toLowerCase()===key));
  if(field)return {field,text:m[2].trim()};
}
// Retain UTF-16 source spans. Do not split a formatted number or a product version.
const typeWords=/^(全职|兼职|实习|合同工|full[ -]time|part[ -]time|internship|contract)$/iu;
const cityNames=new Set(Object.values(terms.cities).flat().map(x=>x.toLowerCase()));
export function* clauses(value:string){
  const cuts=/(?:[\n。；;！？!?]|\.(?=\s|$)|，|(?<!\d),|,(?!\d)|\s+but\s+|(?:但是|但)(?=不|需|要)|、)/giu;
  let from=0;
  for(const m of [...value.matchAll(cuts),{index:value.length,0:''}]){
    const part=value.slice(from,m.index);
    const text=part.trim();
    if(text){
      const start=from+part.indexOf(text);
      const english=text.match(/^(?:we(?:'re| are) (?:hiring|seeking|looking for)|hiring|seeking)\s+(?:an?\s+)?(?:(full[ -]time|part[ -]time|contract|internship)\s+)?([\p{L}#+ -]{2,75}?)\s+(?:based in|in|at)\s+([\p{L} .-]{2,40})$/iu);
      if(english){
        for(const [index,key] of [[1,'type'],[2,'title'],[3,'location']] as const){
          const phrase=english[index];
          if(phrase)yield {text:phrase,start:start+(index===3?text.lastIndexOf(phrase):text.indexOf(phrase)),field:key as Field};
        }
        from=m.index+m[0].length;
        continue;
      }
      const pair=text.match(/^([\p{Script=Han}]{2,6})\s*(全职|兼职|实习)$/u);
      if(pair&&!/负责|需要|希望|必须|参与|接受|要求|至少|每周|经验|提供|支持|工作/u.test(pair[1])){
        yield {text:pair[1],start,field:'location' as Field};
        yield {text:pair[2],start:start+text.lastIndexOf(pair[2]),field:'type' as Field};
      }else yield {text,start,field:undefined};
    }
    from=m.index+m[0].length;
  }
}
export function category(text:string):Field{
  if(/^(?:每(?:个)?(?:周|月|日|天)|周[一二三四五六日]|(?:we |you will )?(?:share|agree|review|update|coordinate|report|attend)\s+)/iu.test(text))return 'duties';
  if(/毕业生|毕业年份|应届|届毕业|graduation year/iu.test(text))return 'experience';
  if(/^(?:向|与|为).{1,24}(?:汇报|报告|同步|沟通|跟进|协调)/u.test(text))return 'duties';
  if(typeWords.test(text))return 'type';
  if(cityNames.has(text.toLowerCase()))return 'location';
  if(/本科|学历|大专|博士|硕士|学位|年(?:工作|相关)?经验|\b(?:bachelor|master|degree|diploma|phd)\b/iu.test(text))return 'experience';
  const tag=tagged(text);
  if(tag)return tag.field;
  for(const k of fields){
    if(k!=='jd'&&labels[k].some(v=>text.toLowerCase().startsWith(v.toLowerCase()+':')||text.startsWith(v+'：')))return k;
  }
  if(/^(岗位|职位|role|position|title)\s*[:：]|工程师$|专员$|设计师$|经理$|研究员$|实习生$|分析师$|\b(?:intern|developer|engineer|analyst)$/iu.test(text))return 'title';
  if(/工作地点|办公地点|^location|^based in/iu.test(text))return 'location';
  if(/远程|混合办公|坐班|现场办公|hybrid|remote|on[ -]site/iu.test(text))return 'mode';
  if(/全职|兼职|实习岗位|full[ -]time|part[ -]time|internship/iu.test(text))return 'type';
  if(/语言|英语|英文|中文|\b(?:english|mandarin|fluency|language)\b/iu.test(text))return 'languages';
  if(/经验|经历|项目背景|experience|years? of|portfolio/iu.test(text))return 'experience';
  if(/负责|职责|维护|搭建|responsibilit|maintain|deliver|build |support /iu.test(text))return 'duties';
  if(/技能|掌握|熟练|skill|proficien/iu.test(text))return 'skills';
  if(/工具|技术|tools?|tech stack/iu.test(text))return 'tools';
  if(/申请|投递|apply|application/iu.test(text))return 'apply';
  return 'other';
}
const negative=/接受无(?:工作)?经验|无(?:工作)?经验(?:也可|可申请)|无需相关经验|不是硬性要求|并非必要|不作为门槛|不作硬性要求|不具备也可|不做要求|不限定|不需要|不纳入要求|不涉及|无需具备|不含|排除|不得|禁止|无需|不需要|不要求|不必|不强制|非必|无须|不作要求|免于|不是必需|\b(?:not (?:a )?(?:required|mandatory|essential|necessary|expected|prerequisite)|no .{1,64} required|no (?:prior |previous )?(?:knowledge|experience|need|requirement)|need not|do(?:es)? not require|without requiring)\b/iu;
function strength(text:string,field:Field):Strength{
  if(negative.test(text))return 'confirm';
  if(/^(?:要求(?!不)|需(?:掌握|熟练|使用|了解|熟悉|能))/u.test(text))return 'required';
  if(/不要求|无需|不强制|非必|不需要|不必|不作要求|不限|待确认|待补充|可选其一|\b(?:not|no|either|possibly|unclear|tbd|or)\b|或|[?？]/iu.test(text))return 'confirm';
  const required=field==='required'||/必备|必须|必需|必选|必要|需要|至少|硬门槛|硬要求|独立完成|得能|须具备|\b(?:must|required|requires|need to|mandatory|essential|minimum)\b/iu.test(text);
  const optional=field==='preferred'||/优先|加分|更佳|更好|可选|\b(?:prefer(?:red|ably)?|bonus|desirable|advantageous|helpful|beneficial|optional|nice[- ]to[- ]have|a plus|a bonus)\b/iu.test(text);
  return required&&optional?'confirm':required?'required':optional?'preferred':'unspecified';
}

// Work in the original UTF-16 string. A phrase from an explicit list can
// remain useful evidence without ever becoming an official search code.
function phrases(line:string,field:Field,level:Strength){
 const tag=tagged(line),input=tag?.text??line;
 const result:{text:string;offset:number;strength:Strength}[]=[];
 const base=line.lastIndexOf(input);
 const split=/\s*(?:[、，,]|(?<=[\p{L}+#]{2})\/(?=[\p{L}]{2})|\s+\/\s+|\s+\b(?:and|or)\b\s+|以及|或者|或|和(?=[\p{Script=Han}A-Z])|并(?=掌握|熟悉|了解|精通)|\s+[和及]\s+)\s*/giu;
 const bounds=[...input.matchAll(split)].map(m=>[m.index!,m[0].length]);
 const list=['skills','tools','required','preferred','languages'].includes(field)||
   /^(?:(?:you |applicants? |candidates? )?must (?:have|know|use|be)|需熟练使用|必须掌握|要求|必备|requires?)\s*/iu.test(input);
 let start=0;
 for(const [end,length]of [...bounds,[input.length,0]]){
  const fragment=input.slice(start,end);
  const localTag=tagged(fragment);
  const trimmed=(localTag?.text??fragment).trim().replace(/^要求\s*/u,'').replace(/^(?:[-*•·]|\d+[.)])\s*/u,'');
  // Use grammatical boundaries, not job IDs or a list of expected skills.
  // Keep original spans even when the employer mixes languages in a clause.
  const tail=trimmed.replace(/[.!?？。]$/u,'').trim();
  const lead=tail.match(/^(?:.{0,70}?\b(?:need to (?:do|perform) (?:independently )?is|no need for|no(?! (?:prior |previous )?(?:experience|knowledge) (?:in|with|of))(?= .+ required$)|requires?|essential skills? (?:include|are)|is required (?:in|for)|must (?:know|use|have(?! experience (?:in|with))|be able to|be proficient in|be familiar with|be skilled in)|(?:familiarity|experience|expertise|background|understanding|proficiency|knowledge|command|practice) (?:of|in|with)|proficient in|familiar with|required|optional|preferred)\s+|.{0,36}?(?:必须|必备|必需|必选|需具备|不强制|不需要|需要|无需|无须|不要求|需熟练|需(?=掌握|使用|熟悉)|独立(?:完成|做|负责)|另有)(?:掌握|熟悉|使用|能用|具备|了解)?\s*|^(?:(?:会|能够|能|熟练)(?:用|使用|操作|编写)|熟悉|掌握|精通|使用|操作|了解|具备|具有|懂|有)\s*)/iu);
  const rest=/(?:为(?:必需|必要|必备)条件|不是硬性要求)$/u.test(tail)?tail:tail.slice(lead?.[0].length??0);
  const namedExperience=/^(?:必须|需要|必需|需)(?:具备|具有|拥有|有)/u.test(tail);
  const term=/不是硬性要求$/u.test(rest)?rest.slice(0,-6).trim():(namedExperience?rest.replace(/(?:相关)?经验$/u,''):rest).replace(/\s*(?:(?:相关)?经验)?(?:为?(?:必要|必需|必备)条件|者优先|优先|为?加分项?|为佳|更佳|更好|(?:experience\s+)?(?:is |are |would be )?(?:not )?(?:a plus|a bonus|an advantage|preferred|required|optional|desirable|helpful|beneficial|advantageous|mandatory|essential|necessary|nice[- ]to[- ]have))$/iu,'').trim();
  if(term&&(list||term!==tail||localTag)&&term.length<=64&&term.split(/\s+/).length<=6&&
     /[\p{L}]/u.test(term)&&!/(?:^(?:too|also|similar|pending clarification|to be confirmed|tbd|please clarify)$|\b(?:must|not|without|no|either|salary)\b|无需|非必|不要求|薪资|至少|经验者)/iu.test(term)){
    const modifier=strength(fragment,localTag?.field??'other');
    const specific=modifier!=='unspecified'&&fragment!==line?modifier:strength(fragment,field);
    const choice=/\s\/\s|\bor\b|或|任选/iu.test(input);
    result.push({text:term,offset:base+start+fragment.indexOf(term),
      strength:choice?'confirm':specific==='unspecified'?level:specific});
  }
  start=end+length;
 }
 return result;
}

export function extract(job:JobInput){
  const items:Requirement[]=[];
  for(const key of fields){
    const value=job[key];
    if(!value)continue;
    let heading:Field|undefined;
    for(const match of value.matchAll(/(?:[^\n。；;！？!?.]|\.(?!\s|$))+[！？!?.]?/gu)){
      const line=match[0].trim();if(!line||/^(待补充或确认|To confirm)[:：]/iu.test(line))continue;
      if(items.length>=1000)throw Error('TOO_MANY_ITEMS');
      if(/[:：]$/u.test(line)){
        heading=tagged(line+' x')?.field;
        if(heading)continue;
      }
      const bullet=/^(?:[-*•·]|\d+[.)])\s*/u.test(line);
      if(!bullet)heading=undefined;
      const field=key==='jd'?(heading??category(line)):key;
      const start=match.index!+match[0].indexOf(line);
      const source='job.'+key;
      const add=(text:string,offset:number,group:Field,level:Strength,code?:string)=>{
        if(items.length>=1000)throw Error('TOO_MANY_ITEMS');
        items.push({...fact('item:'+items.length,text,source,start+offset),category:group,strength:level,...(negative.test(clauseAt(offset))?{negated:true}:{}),...(code?{code}:{})});
      };
      const level=strength(line,field);
      const clauseAt=(offset:number)=>{
        const prior=line.substring(0,offset);
        const left=Math.max(prior.lastIndexOf('，'),prior.lastIndexOf(','));
        return line.slice(left+1).split(/[，,]/u,1)[0];
      };
      const compound=key==='jd'&&/[,，、]/u.test(line)&&['skills','tools'].includes(field);
      add(line,0,compound?'other':field,compound?'unspecified':level);
      // The complete clause is context only when fields are split below.

      if(key==='jd'){
        const parts=Array.from(clauses(line));
        if(parts.length>1&&(parts.some(x=>x.field)||/[，,]|全职|兼职|实习$|\bbut\b/iu.test(line))){
          // A final qualifier can govern a coordinated noun list. Never carry
          // it across job metadata, an earlier qualifier or an alternative.
          const end=parts.at(-1)!;
          const tailRank=strength(end.text,'other');
          const trailingList=/\b(?:and|&)\s+|、|与|和/iu.test(end.text)
            &&/\b(?:required|essential|mandatory|preferred|optional)\s*$|均为必需|均优先/iu.test(end.text)
            &&parts.slice(0,-1).every(part=>!part.field&&part.text.length<50&&
              !['type','location','mode','salary','title','duties','experience'].includes(category(part.text))&&
              strength(part.text,'other')==='unspecified');
          let carry:Strength=trailingList?tailRank:'unspecified';
          // A comma alone does not introduce a skill list. Limit qualifier
          // inheritance to coordinated nouns and explicitly labelled lists.
          let coordinated=trailingList;
          for(const part of parts){
            const text=part.text, pos=part.start;
            const routine=/^(?:(?:另需|还需|日常|定期|每日|每周|协助|配合|主要|并|需)*(?:跟进|整理|更新|参与|核对|汇报|对接|记录|处理|安排|协调|检查|收集|提交|工作包括)|(?:(?:you(?: will)?|regularly|daily|also)\s+)*(?:coordinate|review|update|report|track|prepare|handle|communicate|assist|organize|liaise|manage|monitor|attend|schedule|document)\s+)/iu.test(text);
            const group=part.field??(routine?'duties':category(text));
            const explicit=strength(text,group);
            const metadata=['title','mode','location','type','salary','apply','duties'].includes(group);
            const label=tagged(text)?.field;
            if(metadata||negative.test(text))coordinated=false;
            else if(label)coordinated=['required','preferred','skills','tools'].includes(label);
            else if(/^(?:必须掌握|需掌握|要求掌握|熟悉|掌握|需熟练|熟练|精通|要求|必备|must know |proficient in |familiar with |requires? )/iu.test(text))coordinated=true;
            if(metadata||negative.test(text)||!coordinated)carry='unspecified';
            else if(explicit!=='unspecified')carry=explicit;
            const rank=explicit==='unspecified'&&!metadata?carry:explicit;
            const context=rank==='required'||rank==='preferred'?rank:group;
            const freeList=(coordinated||/、/u.test(line)&&/、$/u.test(line.slice(0,pos).trimEnd()))&&group==='other'&&text.length<=35&&!/^(?:too|also|and|not required|optional|preferred|待确认|面议)$/iu.test(text)&&
              /^(?:[\p{L}\d.+#/-]+(?:\s+[\p{L}\d.+#/-]+){0,4})$/u.test(text);
            const before=items.length;
            if(!metadata){
              for(const word of text.matchAll(skillPattern)){
                if(/^(go|r|ts)$/u.test(word[0]))continue;
                const code=aliases.get(word[0].toLowerCase())||parseRequirements(word[0])?.skills[0];
                add(word[0],pos+word.index!,code?'skills':'tools',rank,code);
              }
              for(const term of phrases(text,freeList?'skills':context,rank)){
                const begin=start+pos+term.offset;
                if(items.slice(before).some(other=>other.start<begin+term.text.length&&other.end>begin))continue;
                if(/^(?:条件|too|also|not required)$/iu.test(term.text))continue;
                add(term.text,pos+term.offset,'skills',term.strength);
              }
            }
            if(before===items.length||metadata||group==='experience'){
              add(text,pos,freeList?'skills':group,rank);
            }
            const choice=/或|\bor\b|任选|\s\/\s/iu.test(text);
            for(const row of items.slice(before)){
              if(negative.test(text)){row.negated=true;row.strength='confirm';}else delete row.negated;
              if(choice){row.alternative=true;row.strength='confirm';}
            }
          }
          continue;
        }
      }
      if(['salary','apply','location','mode','type','title'].includes(field))continue;
      const first=items.length;
      for(const word of line.matchAll(skillPattern)){
        const literal=word[0],index=word.index!;
        if(/^(go|r|ts)$/i.test(literal)&&literal===literal.toLowerCase()&&field!=='skills'&&field!=='tools')continue;
        const code=aliases.get(literal.toLowerCase())||parseRequirements(literal)?.skills[0];
        const local=line.split(/[，,]/u);
        const fragment=local[line.slice(0,index).split(/[，,]/u).length-1];
        const modifier=strength(fragment,'other');
        const specific=modifier!=='unspecified'&&fragment!==line?modifier:strength(fragment,field);
        const rank=negative.test(fragment)||/或|\bor\b/iu.test(line)?'confirm':local.length===1?level:specific!=='unspecified'?specific:level==='unspecified'?'unspecified':'confirm';
        add(literal,index,code?'skills':'tools',rank,code);
      }
      const known=items.slice(first);
      for(const part of phrases(line,field,level)){
        const offset=start+part.offset;
        if(known.some(r=>r.start<offset+part.text.length&&r.end>offset))continue;
        if(line===part.text)continue;
        add(part.text,part.offset,'skills',part.strength);
      }
    }
  }
  for(const item of items){
    const original=job[item.source.slice(4) as Field];
    if(!original)continue;
    const left=original.slice(0,item.start).split(/[，,。;；!?\n]|\.(?=\s|$)/u).at(-1)??'';
    const local=left+item.text+original.slice(item.end).split(/[，,。;；!?\n]|\.(?=\s|$)/u)[0];
    if(item.category==='experience'&&/毕业|应届|学历|本科|硕士|学位|博士|degree|diploma|graduation/iu.test(item.text))item.education=true;
    if(item.negated&&/禁止|不得|排除|\b(?:prohibited|forbidden|must not)\b/iu.test(local))item.excluded=true;
    if(!['skills','tools','languages'].includes(item.category))continue;
    const oneOf=/(?:中(?:的)?|至少|任选|选择)(?:一|1)(?:项|种|门|个)|\b(?:one of|either)\b/iu.test(local);
    const either=/(?:或|任选|\bor\b|\s\/\s)/iu.test(local);
    const both=/(?:与|和|以及|\band\b)/iu.test(local);
    if((both&&either&&!oneOf)||(/[(（]/u.test(local)&&(either||both))){
      item.ambiguous=true;
      item.strength='confirm';
      delete item.alternative;
      delete item.logic;
    }else if(oneOf||either){
      item.alternative=true;item.logic='any';item.strength='confirm';
    }else if(both&&item.strength==='required'){
      item.logic='all';
    }
  }
  const groups=new Map<string,Requirement[]>();
  for(const item of items){
    if(!item.code&&!['skills','tools'].includes(item.category))continue;
    const key=item.code??'literal:'+item.text.normalize('NFKC').trim().toLowerCase().replace(/[ _-]+/gu,' ');
    const list=groups.get(key)??[];
    list.push(item);groups.set(key,list);
  }
  for(const list of groups.values()){
    if((list.some(r=>r.strength==='required')&&list.some(r=>r.strength==='preferred'||r.strength==='confirm'))||
       (list.some(r=>r.negated)&&list.some(r=>!r.negated&&r.strength==='preferred'))){
      for(const r of list){
        r.conflict=list.filter(x=>x.id!==r.id).map(x=>x.id);
        // Preserve the original assertion. Conflicting evidence is reviewed as a group.
      }
    }
  }
  return items;
}

// Manual dispositions preserve the quote and indices. No search or matching is run.
export function reviewed(items:Requirement[],id:string,value:Strength){
  if(!items.some(item=>item.id===id)||!['preferred','required','confirm','unspecified'].includes(value))throw Error('INVALID_REVIEW');
  return items.map(item=>item.id===id?{...item,strength:value,reviewed:true}:{...item});
}
