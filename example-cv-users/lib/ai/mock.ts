import {factKeys,type AiInput,type AiLanguage,type AiMode,type AiSection,type AiSuggestion,type Facts} from './contract.ts';

import type {TranslationSection,TranslationFormat} from './translation-fields.ts';

export const emptyFacts=():Facts=>({organization:'',role:'',activities:'',tools:'',outcomes:''});
const examples:Record<AiSection,Record<AiLanguage,{source:string;suggestion:string}>>={
  introduction:{
    zh:{source:'我用 Figma 整理社区导航设计方案。',suggestion:'我使用 Figma 整理社区导航设计方案。'},
    en:{source:'I used Figma to put together community navigation designs.',suggestion:'I used Figma to organize community navigation designs.'},
  },
  experience:{
    zh:{source:'我用 SQL 整理 12 条调查记录，团队审阅了结果。',suggestion:'我使用 SQL 整理了 12 条调查记录，结果由团队审阅。'},
    en:{source:'I used SQL to organize 12 survey records. The team reviewed the results.',suggestion:'I organized 12 survey records using SQL. The team reviewed the results.'},
  },
  projects:{
    zh:{source:'我用 QGIS 整理社区地图，核对了 12 条路线。',suggestion:'我使用 QGIS 整理社区地图并核对了 12 条路线。'},
    en:{source:'I used QGIS to organize a community map and checked 12 routes.',suggestion:'I organized the community map in QGIS and checked 12 routes.'},
  },
};
export function exampleInput(mode:AiMode,section:AiSection,source:AiLanguage):AiInput{
  const target=mode==='translate'?(source==='zh'?'en':'zh'):source;
  const sample=examples[section][source];
  if(mode==='generate')return {mode,section,source,target,facts:{...emptyFacts(),activities:sample.source}};
  return {mode,section,source,target,text:sample.source};
}
function matchesSample(input:AiInput, sample:AiInput){
  if(input.mode==='generate'&&sample.mode==='generate')return factKeys.every(key=>input.facts[key]===sample.facts[key]);
  return input.mode!=='generate'&&sample.mode!=='generate'&&input.text===sample.text;
}
const fieldExamples:Record<TranslationFormat,Record<AiLanguage,string>>={
  title:{zh:'社区地图',en:'Community Map'},
  name:{zh:'北原社区实验室',en:'Northfield Community Lab'},
  role:{zh:'研究助理',en:'Research Assistant'},
  degree:{zh:'城市规划硕士',en:'Master of Urban Planning'},
  technical:{zh:'地理信息系统',en:'Geographic Information Systems'},
  ui:{zh:'联系我们',en:'Contact us'},
  short:{zh:'社区导航设计',en:'Community navigation design'},
};
export function inlineExample(section:TranslationSection,source:AiLanguage,format?:TranslationFormat){
  return format?fieldExamples[format][source]:(examples[section as AiSection]??examples.introduction)[source].source;
}
export function mockSuggestion(input:AiInput):AiSuggestion{
  if(input.mode==='translate'&&input.text===inlineExample(input.section,input.source,input.format))
    return {suggestion:inlineExample(input.section,input.target,input.format),change_notes:[],
      facts_to_confirm:input.format==='name'?[input.target==='zh'?'合成名称，待核实。':'Synthetic name, unverified.']:[]};
  const section=Object.hasOwn(examples,input.section)?input.section as AiSection:'introduction';
  const sample=exampleInput(input.mode,section,input.source);
  const zh=input.target==='zh';
  if(!matchesSample(input,sample))return {suggestion:'',change_notes:[],
    facts_to_confirm:[zh?'此 Mock 只演示固定合成案例。正式建议仍待真实模型验收。':'The mock covers fixed synthetic fixtures. Real suggestions require model evaluation.']};
  const chosen=examples[section][input.target];
  return {
    suggestion:input.mode==='translate'?chosen.source:chosen.suggestion,
    change_notes:[input.mode==='translate'?(zh?'按原文翻译并保留事实范围。':'Translated within the factual scope of the source.'):
      (zh?'调整了文字表达，保留已提供的事实。':'Reorganized the wording while preserving the supplied facts.')],
    facts_to_confirm:input.mode==='generate'?[zh?'如需加入成果，请先补充已确认的信息。':'Confirm any outcomes before including them.']:[],
  };
}
