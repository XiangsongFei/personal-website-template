// Source: S4.10 (PR #93); preserve the reference menu and data order.
export const oldSections=['profile','introduction','education','experience','projects','skills','awards','contact','links','site-text','files'] as const;
export const oldActions=['save','upload','assign','remove','create-version','restore','publish','unpublish'] as const;
export type OldSection='all'|typeof oldSections[number];
export type OldAction='all'|typeof oldActions[number];
const sectionLabels={
  profile:['个人资料','Profile'],introduction:['个人介绍','Introduction'],education:['教育经历','Education'],
  experience:['工作经历','Experience'],projects:['项目经历','Projects'],skills:['技能','Skills'],awards:['荣誉奖项','Awards'],
  contact:['联系信息','Contact'],links:['链接','Links'],'site-text':['网站文字','Website text'],files:['文件','Files'],
} as const;
const actionLabels={
  save:['保存','Saved'],upload:['上传文件','Uploaded file'],assign:['更新文件引用','Updated file reference'],
  remove:['移除文件引用','Removed file reference'],'create-version':['创建版本','Created version'],
  restore:['恢复为草稿','Restored to draft'],publish:['发布网站','Published'],unpublish:['撤回发布','Unpublished'],
} as const;
export const oldSectionLabel=(key:Exclude<OldSection,'all'>,locale:'zh'|'en')=>sectionLabels[key][locale==='zh'?0:1];
export const oldActionLabel=(key:Exclude<OldAction,'all'>,locale:'zh'|'en')=>actionLabels[key][locale==='zh'?0:1];
export function isOldHistoryUnavailable(section:OldSection,action:OldAction,timeline:boolean){
  return section==='files'||(timeline&&action!=='all'&&action!=='save'&&action!=='restore');
}
