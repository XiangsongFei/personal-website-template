export type Decision = 'ACCEPTED' | 'DECLINED' | 'IGNORED';
export type Status =
  Decision | 'PENDING' | 'CANCELLED' | 'EXPIRED' | 'WITHDRAWN';
export type Receipt = {
  id: string;
  org: string;
  created: string;
  state: Status;
  expires: string;
  read?: boolean;
  company: string;
  companyEn: string;
  name?: string;
};
export type Inbox = {
  rows: Receipt[];
  more: boolean;
  unread: number;
  accepting: boolean;
  badges: boolean;
  blocked: { org: string; company: string; companyEn: string }[];
};
export type Operation =
  | { action: 'mail'; page: number; org?: string }
  | { action: 'mark'; id: string }
  | { action: 'readAll' }
  | { action: 'settings'; accepting: boolean; badges: boolean }
  | { action: 'block' | 'unblock'; org: string }
  | { action: 'withdraw'; org: string; id: string }
  | { action: 'respond'; org: string; id: string; decision: Decision }
  | { action: 'intent'; org: string; id: string; revision: number };
export const statusLabels: Record<Status, [string, string]> = {
  PENDING: ['待回应', 'Awaiting response'],
  ACCEPTED: ['已接受', 'Accepted'],
  DECLINED: ['已拒绝', 'Declined'],
  IGNORED: ['已忽略', 'Ignored'],
  CANCELLED: ['已失效', 'No longer available'],
  EXPIRED: ['已过期', 'Expired'],
  WITHDRAWN: ['企业已撤回', 'Withdrawn by company'],
};
