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
  function setImage(bytes,slot='project:'+projects.entries[0].id){
    const nativeVersion=randomUUID();
    objects.set(nativeVersion,bytes);
    draft.material.files=[{slot,kind:slot==='avatar'?'avatar':'image',assetId:randomUUID(),nativeVersion,objectVersion:randomUUID(),
      displayName:slug+'.png',size:bytes.length,sha256:sha256(bytes)}];
  }
  setImage(alice?fixturePng:fixtureReplacementPng);
  let revision=alice?0:2;
  return {origin,draft,objects,setImage,enabled:true,current:null,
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
