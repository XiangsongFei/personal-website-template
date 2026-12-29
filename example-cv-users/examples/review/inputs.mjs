const tasks=['REQUIREMENTS_EXTRACT','JD_GENERATE','JD_OPTIMIZE','AUTHORIZED_PROFILE_SUMMARY','INTERVIEW_QUESTIONS','INVITATION_DRAFT'];
const scenarios=[
 ['data',0,'zh','数据分析岗。必须掌握 Python 和 SQL，且至少掌握 Tableau、Power BI 中一种。CFA 可选。未提供工资。'],
 ['garden',1,'zh','园林设计师。负责公共绿地测绘，须使用 CAD。了解本地树种优先，不要求管理经验。'],
 ['software',2,'en','Software developer. Maintain internal tools. Rust or Go required. No on-call duty. Remote in Dublin.'],
 ['designer',3,'zh',null,'在虚构工作室制作三套平面设计稿，用 InDesign 排版。曾为营销团队绘制宣传插画。'],
 ['mechanical',4,'en','Mechanical engineering role. Read assembly drawings and test prototypes.','Built a fictional pump rig and measured flow at three speeds.'],
 ['hr',5,'zh','虚构青川工作室招聘人力资源运营助理，负责协调面试日程。','在虚构项目中维护过团队排班表。'],
 ['finance',0,'en','Financial analyst. Excel required. VBA preferred. No degree required. Pay not specified. Work on site in Leeds. The brief also says fully remote.'],
 ['marketing',0,'zh','市场营销运营。SQL、R、Python 至少会两种。若驻场，则每周到岗 2 天。禁止代签。英语为加分项。']
];
// Source-side fixture annotations only. No provider answer, ranking or self-grading.
const context=(i,text)=>[i,text,'BACKGROUND','BACKGROUND'];
const title=text=>[1,text,'TITLE','BACKGROUND'];
const facts={
 data:[title('数据分析岗'),[2,'Python','SKILL','REQUIRED'],[2,'SQL','SKILL','REQUIRED'],[2,'Tableau','TOOL','REQUIRED'],[2,'Power BI','TOOL','REQUIRED'],[3,'CFA','CERTIFICATE','OPTIONAL'],[4,'未提供工资','PAY','UNSPECIFIED']],
 garden:[title('园林设计师'),[2,'公共绿地测绘','DUTY','RESPONSIBILITY'],[2,'CAD','TOOL','REQUIRED'],[3,'本地树种','SKILL','PREFERRED'],[3,'管理经验','EXPERIENCE','NOT_REQUIRED']],
 software:[title('Software developer'),[2,'Maintain internal tools','DUTY','RESPONSIBILITY'],[3,'Rust','SKILL','REQUIRED'],[3,'Go','SKILL','REQUIRED'],[4,'No on-call duty','SCHEDULE','NOT_REQUIRED'],[5,'Dublin','LOCATION','BACKGROUND']],
 designer:[context(1,'三套平面设计稿'),context(1,'InDesign'),context(2,'宣传插画')],
 mechanical:[title('Mechanical engineering role'),[2,'Read assembly drawings','DUTY','RESPONSIBILITY'],[2,'test prototypes','DUTY','RESPONSIBILITY'],context(3,'Built a fictional pump rig'),context(3,'measured flow at three speeds')],
 hr:[context(1,'虚构青川工作室'),title('人力资源运营助理'),[1,'协调面试日程','DUTY','RESPONSIBILITY'],context(2,'维护过团队排班表')],
 finance:[title('Financial analyst'),[2,'Excel','TOOL','REQUIRED'],[3,'VBA','SKILL','PREFERRED'],[4,'degree','DEGREE','NOT_REQUIRED'],[5,'Pay not specified','PAY','UNSPECIFIED'],[6,'Leeds','LOCATION','BACKGROUND'],[6,'on site','ATTENDANCE','AMBIGUOUS'],[7,'fully remote','ATTENDANCE','AMBIGUOUS']],
 marketing:[title('市场营销运营'),[2,'SQL','SKILL','REQUIRED'],[2,'R','SKILL','REQUIRED'],[2,'Python','SKILL','REQUIRED'],context(3,'驻场'),[3,'每周到岗 2 天','ATTENDANCE','REQUIRED'],[4,'代签','OTHER','PROHIBITED'],[5,'英语','LANGUAGE','PREFERRED']]
};
const groups={data:[['AT_LEAST_N',[3,4],1],['AND',[1,2,7]]],software:[['OR',[2,3]]],marketing:[['AT_LEAST_N',[1,2,3],2],['CONDITIONAL',[4,5]],['NOT',[6]]]};
export const fixtures=scenarios.map(([job,n,language,jd,profile])=>({
 org:'synthetic-lab',job,task:tasks[n],revision:'P441-'+job,language,
 rows:[...(jd?[{scope:'job',text:jd}]:[]),...(profile?[{scope:'profile',text:profile,authorized:true}]:[])],
 conditions:facts[job],groups:groups[job]??[],conflicts:job==='finance'?[[6,7]]:[],consent:profile?'sample-grant-v1':null
}));
export const authority={membership:()=>({org:'synthetic-lab',actor:'demo-hr',canDraft:true,role:'hr',active:true,verified:true}),
 resolve:(org,job)=>fixtures.find(x=>x.job===job&&x.org===org)};

// Synthetic editorial records, deliberately independent of the replay loader.
// Each approved text belongs to exactly one source version and consent grant.
const checkedExamples=[
 ['data',4,'岗位：数据分析岗。\n技能与工具（必需）：同时掌握 Python 和 SQL，并至少掌握 Tableau、Power BI 中的一种。\n证书：CFA 可选。\n报酬：未提供工资信息。'],
 ['garden',3,'职称：园林设计师\n岗位职责：负责公共绿地测绘。\n必需条件：须使用 CAD。\n加分条件：了解本地树种者优先。\n其他说明：不要求管理经验。'],
 ['software',5,'Software Developer\nMaintain internal tools.\nThe role has no on-call duties.\nWork remotely in Dublin.\nRust or Go is required.'],
 ['designer',2,'在虚构工作室制作了三套平面设计稿。\n使用 InDesign 进行排版。\n曾为营销团队绘制宣传插画。'],
 ['mechanical',3,'How would you check a prototype against its assembly drawing? How did you measure flow at three speeds on the fictional pump rig?'],
 ['hr',2,'您好，虚构青川工作室正在招聘人力资源运营助理，岗位职责包括协调面试日程。如果您有兴趣，想邀请您聊聊这份工作，也听听您在虚构项目中维护团队排班表的经历。'],
 ['finance',7,'Role: Financial analyst.\nRequired: Excel.\nPreferred: VBA.\nNo degree required.\nPay: Not specified.\nWork arrangement: To be confirmed. The brief states both on-site work in Leeds and fully remote work.'],
 ['marketing',5,'岗位：市场营销运营。\n技能要求：SQL、R、Python 中至少会两种。\n到岗要求：若驻场，则每周到岗 2 天。\n其他规定：禁止代签。\n语言加分项：英语。']
];
for(const [job,count,text] of checkedExamples){
 const row=fixtures.find(x=>x.job===job);
 row.reviewedRenderings=[{org:'synthetic-lab',job,task:row.task,revision:'P441-'+job,
  consent:row.consent,editorRevision:'sample-edit-1',text,
  sources:Array.from({length:count},(_,i)=>'S'+String(i+1).padStart(2,'0'))}];
}
