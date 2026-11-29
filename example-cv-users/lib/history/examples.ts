import type {Activity,Content,Field,Section,Version,VersionDetail} from './model';

const projectId='b79afcb1-ce69-4c53-ac31-e25ceddf9bf5';
const before='a91ccafd-3fed-4f31-a57a-ca1f6993c999';
const after='da3bdec9-b3fe-43f8-a764-dd0caf1f73d2';
const exampleVersions:Version[]=[
  {id:after,at:'2026-11-28T09:15:00Z',kind:'named',number:2,section:'projects',name:'Portfolio update'},
  {id:before,at:'2026-11-27T08:00:00Z',kind:'named',number:1,section:'projects',name:'Initial portfolio'},
];
const order:Section[]=['projects','files','introduction','contact','skills','education','experience','awards','profile','links','site-text'];
const dates=['2026-11-28T09:15:00Z','2026-11-28T08:30:00Z','2026-11-27T08:00:00Z'];
export const exampleActivities:Activity[]=order.map((section,index)=>({
  id:'example-'+index,section,at:dates[index<3?0:index<7?1:2],revision:index===0?2:1,
  action:section==='files'?'assign':'save',
  ...(index===0?{versionId:after}:section==='files'?{slot:'avatar'}:{}),
}));
const translation=(key:string,zh:string,en:string):Field[]=>[{key,locale:'zh',value:zh},{key,locale:'en',value:en}];
function projects(revised:boolean):Content{
  return {fields:[],groups:[{key:'records',items:[{id:projectId,fields:[
    ...translation('title','社区地图','Community map'),
    ...translation('description',revised?'梳理了步行无障碍路线和数据来源。':'梳理了步行路线。',revised?'Mapped accessible walking routes and documented the data sources.':'Mapped walking routes.'),
  ]}]}],files:[{slot:'project:'+projectId,name:revised?'map-revised.png':'map.png',version:revised?'2':'1'}]};
}
export const exampleDetails:VersionDetail[]=exampleVersions.map(version=>({
  version,content:projects(version.number===2),current:projects(true),
}));
