import type {Activity, Content, Field, Section, Version, VersionDetail} from './model';

import {sampleFileReferences,sampleProjectId as projectId} from './sample-media.ts';
const methodId='ee2249e4-bb17-48a4-8651-dcf52a883f54';
const before='a91ccafd-3fed-4f31-a57a-ca1f6993c999';
const after='da3bdec9-b3fe-43f8-a764-dd0caf1f73d2';
const projectBefore='projects:1',projectAfter='projects:2';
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

function files(revision:number):Content{
  return {fields:[],groups:[],files:sampleFileReferences(revision)};
}

function site(revised:boolean):Content{
  const community=projects(revised);
  return {
    fields:[
      ...translation('name','示例候选人','Sample candidate'),
      ...translation('text','关注社区设计与步行无障碍。','Working on community design and accessible walking routes.'),
    ],
    groups:[
      {...community.groups[0],key:'projects'},
      ...community.groups.slice(1),
      {key:'experience',items:[{id:'139a7419-bf22-4e4d-ba67-b34421e221ab',fields:[
        ...translation('organization','社区设计工作室','Community design studio'),
        ...translation('title','研究与设计','Research and design'),
      ]}]},
      {key:'skills',items:[{id:'634fc833-134e-4136-b1e0-b1a505207c91',fields:[
        ...translation('name','地图绘制与无障碍观察','Mapping and accessibility research'),
      ]}]},
    ],
    files:sampleFileReferences(revised?5:1),
  };
}

// Each event points to the complete reference set at its own revision.
const fileTimes=['2026-11-26T08:00:00Z','2026-11-28T08:20:00Z','2026-11-28T08:25:00Z',
  '2026-11-28T08:27:00Z','2026-11-28T08:30:00Z'];
const fileVersions:Version[]=fileTimes.map((at,index)=>({
  id:'files:'+(index+1),at,kind:'revision',number:index+1,section:'files',
}));
const versions:Version[]=[
  {id:after,at:'2026-11-28T10:00:00Z',kind:'named',number:2,section:'projects',name:'Portfolio update'},
  {id:before,at:'2026-11-27T09:00:00Z',kind:'named',number:1,section:'projects',name:'Initial portfolio'},
  {id:projectAfter,at:'2026-11-28T09:15:00Z',kind:'revision',number:2,section:'projects'},
  {id:projectBefore,at:'2026-11-27T08:00:00Z',kind:'revision',number:1,section:'projects'},
  ...fileVersions,
];

const order:Section[]=['introduction','contact','skills','education','experience','awards','profile','links','site-text'];
export const exampleActivities:Activity[]=[
  {id:'example-project',section:'projects',at:'2026-11-28T09:15:00Z',revision:2,action:'save',versionId:projectAfter},
  ...fileVersions.slice(1).map((version,index):Activity=>({
    id:'example-file-'+version.number,section:'files',at:version.at,revision:version.number,action:'assign',
    slot:sampleFileReferences(1)[index].slot,versionId:version.id,
  })).reverse(),
  ...order.map((section,index):Activity=>({
    id:'example-'+section,section,at:index<5?'2026-11-28T07:40:00Z':'2026-11-27T08:00:00Z',revision:1,action:'save',
  })),
];

export const exampleDetails:VersionDetail[]=versions.slice().sort((left,right)=>Date.parse(right.at)-Date.parse(left.at)).map(version=>{
  if(version.section==='files')return {version,content:files(version.number),current:files(5)};
  const make=version.kind==='named'?site:projects;
  return {version,content:make(version.number===2),current:make(true)};
});

export function exampleVersionName(id:string,locale:'zh'|'en'){
  if(locale==='zh')return id===after?'作品集更新':id===before?'初版作品集':undefined;
}

export function exampleActivityBefore(item:Activity){
  const id=item.versionId===projectAfter?projectBefore:
    item.section==='files'&&item.revision&&item.revision>1&&item.versionId==='files:'+item.revision?'files:'+(item.revision-1):null;
  return exampleDetails.find(detail=>detail.version.id===id&&detail.version.section===item.section&&detail.version.number+1===item.revision);
}
