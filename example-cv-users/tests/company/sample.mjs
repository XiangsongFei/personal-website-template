import {emptyCompany,newItem} from '../../lib/company/model.ts';

// Entirely fictional bilingual company and projects. Never seed an actual organisation.
export function sampleCompany(){
  const doc=emptyCompany(),p=newItem('product'),q=newItem('product'),c=newItem('case');
  doc.zh={name:'栖木空间研究社',tagline:'给城市留一处可以停下来的绿意。',introduction:'我们为小型公共空间提供景观设计与长期养护建议。',founded:'2021 年',location:'海棠市',industry:'景观设计',history:'2021 年成立。2024 年增设植物观察室。',business:'口袋公园、校园庭院与雨水花园。',strengths:'现场观察、季节记录、长期养护。',culture:'每周一次开放评图。',credentials:'海棠市庭院概念展入选作品',team:'设计师和园艺师共同参与现场工作。',office:'采光充足的旧仓库。',contact:'studio@example.invalid',join:'欢迎关注我们的公开岗位。'};
  doc.en={name:'Perch Landscape Studio',tagline:'A green pause in the city.',introduction:'We design small public spaces and plan for their long-term care.',founded:'2021',location:'Haitang',industry:'Landscape design',history:'Founded in 2021. Opened a plant observation room in 2024.',business:'Pocket parks, school courtyards and rain gardens.',strengths:'Site observation, seasonal records and ongoing care.',culture:'A weekly open design critique.',credentials:'Selected for the Haitang Courtyard Concepts exhibition.',team:'Our designers and horticulturists collaborate on site.',office:'A former warehouse filled with daylight.',contact:'studio@example.invalid',join:'Explore our published opportunities.'};
  Object.assign(p.zh,{name:'庭院微更新',intro:'从日常活动动线入手。',detail:'测绘、设计、落地跟踪。'});
  Object.assign(p.en,{name:'Courtyard renewal',intro:'Start with everyday routes.',detail:'Survey, design and follow-up.'});
  Object.assign(q.zh,{name:'花园观察',intro:'记录季节变化。'});
  Object.assign(q.en,{name:'Garden notes',intro:'Document seasonal change.'});
  Object.assign(c.zh,{name:'北岸庭院',background:'校园庭院闲置。',need:'提供室外阅读空间。',solution:'树荫下设置座椅。',outcome:'庭院恢复开放。'});
  Object.assign(c.en,{name:'North Bank',background:'An unused school courtyard.',need:'An outdoor reading space.',solution:'Seating in the shade.',outcome:'The courtyard reopened.'});
  p.related=c.id;p.link='https://portfolio.example.invalid/garden';
  doc.items=[p,q,c];return doc;
}
