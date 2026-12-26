export type Plan = {
  code: string;
  price: number;
  slots: number;
  allowance: number;
  unit_points: number;
  breakdown: boolean;
  revision: number;
};
export type Order = {
  id: string;
  state: string;
  plan: string;
  amount: number;
  created: string;
  paid_at: string | null;
  refunded_at: string | null;
  quote_version: number;
  current_order: boolean;
};
export type Account = {
  plan: string;
  manage: boolean;
  state: string;
  until: string | null;
  plans: Plan[];
  orders: Order[];
  ledger: {
    operation: string;
    units: number;
    demo_points: number;
    created: string;
  }[];
  units: number;
  points: number;
  active: number;
  detail:
    | { operation: string; calls: number; units: number; points: number }[]
    | null;
};
export type Complaint = {
  id: string;
  subject: string;
  details: string;
  state: string;
  response: string;
  revision: number;
  created: string;
};
export type Desk = {
  plans: Plan[];
  tickets: Complaint[];
  history: {
    operation: string;
    category: string;
    ref: string;
    occurred: string;
    authority: string;
  }[];
  people: {
    tag: string;
    frozen: boolean;
    managed: boolean;
    protected: boolean;
  }[];
  companies: {
    id: string;
    zh: string;
    en: string;
    revision: number;
    status: string;
  }[];
  metrics: Record<string, number>;
};
export const captions: Record<string, [string, string]> = {
  approve: ['批准认证', 'Approved'],
  reject: ['驳回认证', 'Rejected'],
  disable: ['所有者停用', 'Disabled'],
  disableOrg: ['运营停用', 'Disabled by operations'],
  restore: ['解冻', 'Restored'],
  freeze: ['冻结', 'Frozen'],
  resolve: ['处理工单', 'Handled case'],
  configure: ['调整套餐', 'Plan change'],
  MANUAL: ['人工复核', 'Manual review'],
  SAFETY: ['安全处置', 'Safety'],
  CONFIG: ['参数调整', 'Configuration'],
  CASE: ['工单跟进', 'Case review'],
  OPS: ['运营人员', 'Operator'],
  ADMIN: ['管理员', 'Administrator'],
  HR: ['招聘 HR', 'Recruiter'],
  VIEWER: ['只读成员', 'Viewer'],
  OWNER: ['所有者', 'Owner'],
  REVIEWER: ['审核人员', 'Reviewer'],
  free: ['免费', 'Free'],
  pro: ['专业', 'Pro'],
  enterprise: ['企业', 'Enterprise'],
  FREE: ['免费状态', 'Free'],
  ACTIVE: ['生效中', 'Active'],
  EXPIRED: ['已到期', 'Expired'],
  ENDING: ['期末结束', 'Ends at term'],
  PENDING: ['待处理', 'Pending'],
  PAID: ['已模拟支付', 'Simulated payment'],
  VOID: ['已作废', 'Void'],
  REFUNDED: ['已模拟退款', 'Simulated refund'],
  CONTACT: ['招聘联系', 'Contact'],
  COMPANY: ['企业举报', 'Company report'],
  ACCESS: ['权限问题', 'Access'],
  BILLING: ['模拟订单', 'Demo order'],
  OTHER: ['其他', 'Other'],
  OPEN: ['待受理', 'Open'],
  REVIEW: ['人工处理中', 'In review'],
  DISMISSED: ['未采纳', 'Dismissed'],
  RESOLVED: ['已处理', 'Resolved'],
  members: ['合成账号', 'Accounts'],
  organizations: ['企业', 'Organizations'],
  verified: ['已认证', 'Verified'],
  pending: ['待审核', 'Awaiting review'],
  openCases: ['未结工单', 'Open cases'],
  tasks: ['招聘任务', 'Tasks'],
  units: ['模拟 AI 单位', 'Mock AI units'],
  points: ['示例成本点', 'Demo cost points'],
  paid: ['已付模拟订单', 'Paid demo orders'],
  refunds: ['模拟退款', 'Demo refunds'],
  subscriptions: ['有效模拟订阅', 'Demo subscriptions'],
  DRAFT: ['草稿', 'Draft'],
  VERIFIED: ['已认证', 'Verified'],
  DISABLED: ['已停用', 'Disabled'],
  REJECTED: ['已驳回', 'Rejected'],
  practice: ['个人练习', 'Practice'],
  create: ['JD 草稿', 'JD draft'],
  prepare: ['邀请草稿', 'Invitation draft'],
  confirm: ['启动', 'Start'],
  resume: ['恢复', 'Resume'],
  execute: ['确认意向', 'Confirmed intent'],
  edit: ['编辑', 'Edit'],
};
