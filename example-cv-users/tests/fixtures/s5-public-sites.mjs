// Synthetic in-memory publication and byte bindings. All visitor requests go through the built Users Worker.
import {randomUUID} from 'node:crypto';
import {emptyTextContent,textSections} from '../../lib/editor/resume-text.ts';
import {defaultPreviewAppearance} from '../../lib/editor/preview-appearance.ts';
import {parseVersionMaterial} from '../../lib/editor/site-version-persistence.ts';
import {sha256} from '../../scripts/j1-a/inputs.mjs';
import {TEST_KEY,TEST_ORIGIN} from '../auth-fixture.mjs';
import {runtime} from '../runtime.mjs';
import {fixturePng,fixtureReplacementPng} from './private-assets.mjs';

const row=(zh,en,extra={})=>({id:randomUUID(),position:0,translations:{zh,en},...extra});
const method=value=>[{id:randomUUID(),position:0,value}];

function createSite(slug){
  const alice=slug==='alice';
  const origin='https://'+slug+'.sites.example.test';
  const siteId=randomUUID();
  const sections=Object.fromEntries(textSections.map(key=>[key,emptyTextContent(key)]));
  const {profile,education,experience,projects,skills,awards,contact,links}=sections;
  const name=alice?'Alice Lin':'Bob Chen';
  profile.translations.zh.name=alice?'林知夏':'陈远舟';
  profile.translations.en.name=name;
  Object.assign(profile.shared,{avatarInitials:alice?'AL':'BC',footerName:name,copyright:'© 2026'});
  const intro=alice?row(
    '我是林知夏，一名城市信息设计师。\n我把步行调查和居民口述绘成地图，记录一条街从清晨到深夜的变化。',
    'I’m Alice, an information designer. I walk city streets and map the stories people tell me about how their neighbourhood changes from dawn to dusk.'
  ):row(
    '我是陈远舟，研究海洋声音的工程师。\n我为野外团队设计低功耗录音设备，也写工具，从潮汐声中辨认鲸群的歌声。',
    'I’m Bob, an acoustic engineer. I build low-power recorders for field teams and write software to distinguish whale songs from the sound of the tide.'
  );
  education.entries=[alice?row(
    {title:'南湾设计学院',program:'信息设计与城市研究',period:'2018 – 2022'},
    {title:'South Bay School of Design',program:'Information Design & Urban Studies',period:'2018 – 2022'},
    {category:'undergraduate'}
  ):row(
    {title:'蓝屿理工学院',program:'声学与信号处理',period:'2017 – 2020'},
    {title:'Blue Isle Institute of Technology',program:'Acoustics & Signal Processing',period:'2017 – 2020'},
    {category:'graduate'}
  )];
  experience.entries=[alice?row(
    {organization:'街角图志工作室',title:'信息设计师',period:'2022 至今',description:'与社区图书馆合作，把旧地名和当代街景编成可步行的城市读本。'},
    {organization:'Corner Atlas Studio',title:'Information Designer',period:'2022 – Present',description:'I work with libraries to turn historic place names and street photographs into walking guides.'}
  ):row(
    {organization:'远岸声学实验室',title:'信号处理工程师',period:'2020 至今',description:'设计水下录音阵列，在岸站与浮标之间同步采样时钟。'},
    {organization:'Farshore Acoustics Lab',title:'Signal Processing Engineer',period:'2020 – Present',description:'I design hydrophone arrays and synchronise sampling clocks across buoys and coastal stations.'}
  )];
  projects.entries=[alice?row(
    {title:'树荫里的夏天',period:'2025',description:'沿三条通学路测量午后树荫，绘制适合孩子步行的夏季路线图。'},
    {title:'A Summer in Shade',period:'2025',description:'I mapped afternoon shade on three school routes to help children find cooler paths home.'},
    {methods:{zh:method('实地测绘 · 数据可视化'),en:method('Field mapping · Data visualisation')}}
  ):row(
    {title:'潮间带听音站',period:'2024 – 2026',description:'将一整夜的水下录音压缩成可检索的频谱，让研究员按潮位回听。'},
    {title:'Tidal Listening Station',period:'2024 – 2026',description:'A searchable spectrogram lets researchers replay a night of underwater sound by tide level.'},
    {methods:{zh:method('频谱分析 · 嵌入式开发'),en:method('Spectral analysis · Embedded systems')}}
  )];
  skills.entries=[alice?row({title:'制图',items:'地图设计、排印、QGIS'},{title:'Cartography',items:'Map design, typography, QGIS'}):
    row({title:'工程',items:'传感器、数字滤波、Rust'},{title:'Engineering',items:'Sensors, digital filters, Rust'})];
  awards.entries=[alice?row({name:'南湾社区设计奖',year:'2025'},{name:'South Bay Community Design Award',year:'2025'}):
    row({name:'蓝屿海洋研究奖',year:'2024'},{name:'Blue Isle Marine Research Prize',year:'2024'})];
  contact.translations=alice?{zh:{availability:'欢迎一起记录街区故事。'},en:{availability:'Let’s map your neighbourhood.'}}:
    {zh:{availability:'欢迎交流海上观测项目。'},en:{availability:'Get in touch about marine fieldwork.'}};
  links.shared.email=slug+'@example.test';
  sections['site-text'].translations={zh:{projectHeading:alice?'精选地图':'海洋项目'},en:{projectHeading:alice?'Selected maps':'Marine projects'}};
  sections['site-text'].navigation={zh:{contact:'联系'},en:{contact:'Contact'}};
  const appearance={...defaultPreviewAppearance,...(alice?{palette:'evergreen',font:'reading'}:{palette:'indigo',layout:'compact'})};
  const draft={basis:{siteId,introduction:1,sections:Object.fromEntries(textSections.map(key=>[key,1])),appearance:1,methodPairs:0,files:1},
    material:{introduction:{schema_version:1,entries:[intro]},sections,appearance,methodPairs:[],files:[]}};
  const objects=new Map();
  function setImages(images){
    draft.material.files=Object.entries(images).map(([slot,bytes])=>{
      const nativeVersion=randomUUID();
      objects.set(nativeVersion,bytes);
      return {slot,kind:slot==='avatar'?'avatar':'image',assetId:randomUUID(),nativeVersion,objectVersion:randomUUID(),
        displayName:slug+'.png',size:bytes.length,sha256:sha256(bytes)};
    });
  }
  function setImage(bytes,slot='project:'+projects.entries[0].id){
    setImages({[slot]:bytes});
  }
  setImage(alice?fixturePng:fixtureReplacementPng);
  let revision=alice?0:2;
  return {origin,draft,objects,setImage,setImages,enabled:true,current:null,
    publish(){
      const snapshot=structuredClone(draft);
      parseVersionMaterial(snapshot,siteId);
      this.current={origin,siteId,snapshotId:randomUUID(),publicationRevision:++revision,snapshot,
        references:snapshot.material.files.map(({slot})=>({slot,referenceId:randomUUID()}))};
    },
    withdraw(){this.current=null;revision++;},
  };
}

export function publicSites(){
  const alice=createSite('alice'),bob=createSite('bob');
  const sites=new Map([alice,bob].map(site=>[new URL(site.origin).hostname,site]));
  const missing=()=>new Response(null,{status:404});
  const mf=runtime({bindings:{USERS_MODE:'isolated',USERS_PROJECT_REF:'isolated-users',
    USERS_SUPABASE_URL:'https://users.auth.example.invalid',USERS_PUBLISHABLE_KEY:TEST_KEY,USERS_APP_ORIGIN:TEST_ORIGIN,
    USERS_PUBLICATION_PUBLIC_MODE:'j6-candidate'},serviceBindings:{
    async USERS_J6_PUBLIC_RELEASE(request){
      const site=sites.get((await request.json()).hostname);
      return site?.enabled&&site.current?Response.json(site.current):missing();
    },
    async USERS_J6_PUBLIC_FILE(request){
      const input=await request.json();
      const site=sites.get(input.hostname);
      const release=site?.current;
      if(!site?.enabled||!release||input.siteId!==release.siteId||input.snapshotId!==release.snapshotId||
        input.publicationRevision!==release.publicationRevision)return missing();
      const ref=release.references.find(row=>row.referenceId===input.referenceId);
      const file=release.snapshot.material.files.find(row=>row.slot===ref?.slot);
      const bytes=site.objects.get(input.version);
      return file&&file.assetId===input.assetId&&file.nativeVersion===input.version&&bytes?new Response(bytes):missing();
    },
  }});
  return {alice,bob,mf};
}

// Extend the ordinary profiles in-place before taking a new synthetic snapshot.
export function extendProfile(site){
  const alice=site.origin==='https://alice.sites.example.test';
  const {profile,education,experience,projects,skills,links,contact}=site.draft.material.sections;
  const append=(section,item)=>section.entries.push({...item,position:section.entries.length});
  profile.translations.zh.avatarLabel=alice?'林知夏的地图标志':'陈远舟的声波标志';
  profile.translations.en.avatarLabel=alice?'Alice Lin map emblem':'Bob Chen wave emblem';
  append(education,row(
    {title:alice?'河湾社区学院':'海岛野外观测学校',program:alice?'城市口述史':'海洋生态',period:'2019.07 – 2019.08',
      grade:'优秀',courseTitle:alice?'街巷记忆工作坊':'近海观测实习',courseDescription:alice?
        '每周沿同一条街散步，记录沿街店铺的更替。结课时，和居民一起为消失的店铺补绘招牌。':
        '从布放传感器到整理原始数据，完成一次覆盖完整潮汐周期的近岸调查。'},
    {title:alice?'Riverbend Community College':'Island School for Field Observation',
      program:alice?'Oral History of Cities':'Marine Ecology',period:'July – August 2019',grade:'Distinction',
      courseTitle:alice?'Street Memory Workshop':'Coastal Field Methods',courseDescription:alice?
        'Each week we walked the same street to document changes in local shops. Residents helped us redraw signs for the shops that had closed.':
        'Deployed sensors and catalogued a complete tidal cycle of recordings from the rocky shore.'},
    {category:'summerSchool'}
  ));
  append(experience,alice?row(
    {organization:'南湾城市档案馆',title:'地图编辑实习生',period:'2021 – 2022',description:'对照三版旧地图，核对街名变迁。\n与志愿者逐段复走早期公交线路，标出已经迁移的车站。'},
    {organization:'South Bay City Archives',title:'Cartography Intern',period:'2021 – 2022',description:'Matched street names across three editions of the city atlas.\nWalked old bus routes with volunteers to identify relocated stops.'}
  ):row(
    {organization:'海峡环境观测站',title:'研究助理',period:'2018 – 2020',description:'核对水听器校准记录，区分航道噪声与动物鸣声。'},
    {organization:'Strait Environmental Observatory',title:'Research Assistant',period:'2018 – 2020',description:'Reviewed hydrophone calibration records to distinguish vessel noise from animal calls.'}
  ));
  const path=site.origin+'/';
  projects.entries[0].translations.zh.href=path+'#contact';
  projects.entries[0].translations.en.href=path+'en#contact';
  append(projects,row(
    {title:alice?'渡口的最后一班船':'浮标的冬季日志',period:'2023',href:path+'#experience',description:alice?
      '把渡轮时刻、口述记录与沿岸步道叠在同一张地图上，呈现夜班工人回家的路径。':'对比不同水深的温度曲线，复核浮标在寒潮期间的采样间隔。'},
    {title:alice?'The Last Ferry':'Winter Buoy Log',period:'2023',href:path+'en#experience',description:alice?
      'Layered ferry timetables, oral histories and shore paths to trace the journey home for night workers.':
      'Compared water temperatures at several depths to check the sampling interval during cold spells.'},
    {methods:{zh:method(alice?'路线分析':'时间序列'),en:method(alice?'Route analysis':'Time series')}}
  ));
  append(skills,alice?row({title:'田野调查',items:'访谈、档案整理'},{title:'Fieldwork',items:'Interviews, archival research'}):
    row({title:'数据分析',items:'Python、时频分析'},{title:'Analysis',items:'Python, time-frequency analysis'}));
  links.shared.email=(alice?'alice.lin+neighbourhood-cartography':'bob.chen+underwater-acoustics')+'@field-research.example.test';
  contact.focus=[row({title:alice?'公共空间':'近岸监测',detail:alice?'步行与无障碍出行':'季节性声景变化'},
    {title:alice?'Public space':'Coastal monitoring',detail:alice?'Walking and accessible mobility':'Seasonal soundscapes'})];
  contact.status=[row({title:'开放合作',detail:'欢迎邮件联系'},{title:'Open to collaboration',detail:'Please contact me by email'},{statusType:'open'})];
}
