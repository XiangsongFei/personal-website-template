import type {Activity, Content, Field, Section, Version, VersionDetail} from './model';

const projectId='b79afcb1-ce69-4c53-ac31-e25ceddf9bf5';
const methodId='ee2249e4-bb17-48a4-8651-dcf52a883f54';
const before='a91ccafd-3fed-4f31-a57a-ca1f6993c999';
const after='da3bdec9-b3fe-43f8-a764-dd0caf1f73d2';
const fileBefore='files:1',fileAfter='files:2';
const translation=(key:string,zh:string,en:string):Field[]=>[{key,locale:'zh',value:zh},{key,locale:'en',value:en}];

function projects(revised:boolean):Content{
  return {fields:[],groups:[
    {key:'records',items:[{id:projectId,fields:[
      ...translation('title','社区地图','Community map'),
      ...translation('description',
        revised?'梳理了步行无障碍路线和数据来源。新增了路段坡度、坡道与人行横道说明，注明了现场调查与开放数据的更新时间。公开展示前，团队还对连接公共交通的路线进行了复核。后续维护将优先跟踪施工改线和临时通行变化。':
          '梳理了社区步行路线，记录了各段路线的起点和终点。',
        revised?'Mapped accessible walking routes and documented the data sources. The update adds slope, curb-ramp and crossing details, with dates for field surveys and open data. Routes connecting public transit were checked before the portfolio update. Future maintenance will track construction detours and temporary access changes.':
          'Mapped walking routes through the neighborhood and recorded where each segment starts and ends.'),
    ]}]},
    {key:'methods:'+projectId+':en',items:[{id:methodId,fields:[{key:'method',locale:'en',value:revised?'Accessibility survey':'Route survey'}]}]},
  ],files:[]};
}

function portrait(revised:boolean):Content{
  return {fields:[],groups:[],files:[{slot:'avatar',name:revised?'portrait-updated.png':'portrait.png',
    version:revised?'a71535b4-5356-4893-a3b1-1ea16feb9484':'73e9ad7e-6352-4557-b1ba-108a46712a41'}]};
}

const versions:Version[]=[
  {id:after,at:'2026-11-28T09:15:00Z',kind:'named',number:2,section:'projects',name:'Portfolio update'},
  {id:fileAfter,at:'2026-11-28T08:30:00Z',kind:'revision',number:2,section:'files'},
  {id:before,at:'2026-11-27T08:00:00Z',kind:'named',number:1,section:'projects',name:'Initial portfolio'},
  {id:fileBefore,at:'2026-11-26T08:00:00Z',kind:'revision',number:1,section:'files'},
];

const order:Section[]=['projects','files','introduction','contact','skills','education','experience','awards','profile','links','site-text'];
const dates=['2026-11-28T09:15:00Z','2026-11-28T08:30:00Z','2026-11-27T08:00:00Z'];
export const exampleActivities:Activity[]=order.map((section,index)=>({
  id:'example-'+index,section,at:dates[index===0?0:index<7?1:2],revision:index<2?2:1,
  action:section==='files'?'assign':'save',
  ...(index===0?{versionId:after}:section==='files'?{slot:'avatar',versionId:fileAfter}:{}),
}));

export const exampleDetails:VersionDetail[]=versions.map(version=>{
  const make=version.section==='files'?portrait:projects;
  return {version,content:make(version.number===2),current:make(true)};
});

export function exampleVersionName(id:string,locale:'zh'|'en'){
  if(locale==='zh')return id===after?'作品集更新':id===before?'初版作品集':undefined;
}

export function exampleActivityBefore(item:Activity){
  const id=item.versionId===after?before:item.versionId===fileAfter?fileBefore:null;
  return exampleDetails.find(detail=>detail.version.id===id&&detail.version.section===item.section&&detail.version.number+1===item.revision);
}
