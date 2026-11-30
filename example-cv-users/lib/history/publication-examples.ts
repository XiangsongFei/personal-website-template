import type {Activity,VersionDetail} from './model.ts';

const publicationSection='publication' as const;
const first='publication:1', updated='publication:2';
// Fixed demonstration only. Opening the sample or choosing a sample state never writes history.
export const publicationExampleActivities:Activity[]=[
  {id:'publication-event:4',section:publicationSection,action:'republish',revision:4,at:'2026-11-29T08:00:00Z',versionId:updated},
  {id:'publication-event:3',section:publicationSection,action:'unpublish',revision:3,at:'2026-11-28T08:00:00Z'},
  {id:'publication-event:2',section:publicationSection,action:'update-publication',revision:2,at:'2026-11-27T08:00:00Z',versionId:updated},
  {id:'publication-event:1',section:publicationSection,action:'publish',revision:1,at:'2026-11-26T08:00:00Z',versionId:first},
];

export const publicationExampleDetails:VersionDetail[]=[
  {version:{id:updated,section:publicationSection,kind:'published',number:2,at:publicationExampleActivities[2].at},
    content:{fields:[
      {key:'name',locale:'zh',value:'示例履历'},{key:'introduction',locale:'zh',value:'关注社区设计与步行无障碍，目前在完善社区地图。'},
      {key:'name',locale:'en',value:'Example portfolio'},{key:'introduction',locale:'en',value:'I work on accessible community design and am updating the neighborhood map.'},
    ],groups:[],files:[]},current:null},
  {version:{id:first,section:publicationSection,kind:'published',number:1,at:publicationExampleActivities[3].at},
    content:{fields:[
      {key:'name',locale:'zh',value:'示例履历'},{key:'introduction',locale:'zh',value:'关注社区设计与步行无障碍。'},
      {key:'name',locale:'en',value:'Example portfolio'},{key:'introduction',locale:'en',value:'I work on accessible community design.'},
    ],groups:[],files:[]},current:null},
];
