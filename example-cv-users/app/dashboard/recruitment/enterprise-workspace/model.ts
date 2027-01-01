import { uuid } from '../../../../lib/business/protocol.mjs';
import {
  validCompanyData,
  type CompanyData,
} from '../../../../lib/recruitment/company.ts';

export type Text = (zh: string, en: string) => string;
export const roles = {
  owner: ['所有者', 'Owner'],
  admin: ['管理员', 'Administrator'],
  hr: ['招聘人员', 'Recruiter'],
  viewer: ['只读成员', 'Viewer'],
} as const;
export type Role = keyof typeof roles;
export const states = {
  draft: ['草稿', 'Draft'],
  pending: ['审核中', 'In review'],
  rejected: ['已退回', 'Changes requested'],
  approved: ['已认证', 'Verified'],
  expired: ['认证过期', 'Verification expired'],
  unavailable: ['招聘暂停', 'Recruiting suspended'],
  disabled: ['已停用', 'Disabled'],
} as const;
export type Organization = {
  companySite?:boolean;
  companyWritable?:boolean;
  companyPublish?:boolean;
  org: string;
  name: string;
  role: Role;
  revision: number;
  state: keyof typeof states;
  profile: CompanyData;
  memberRef?: string | null;
  expires?: string | null;
  reason?: string | null;
};
export function validTeams(rows: Organization[]) {
  return (
    Array.isArray(rows) &&
    rows.every(
      (o) =>
        o &&
        uuid(o.org) &&
        typeof o.name === 'string' &&
        Number.isSafeInteger(o.revision) &&
        o.revision > 0 &&
        Object.hasOwn(roles, o.role) &&
        Object.hasOwn(states, o.state) &&
        (o.memberRef == null || uuid(o.memberRef)) &&
        (o.reason == null || typeof o.reason === 'string') &&
        (o.state !== 'approved' ||
          (typeof o.expires === 'string' &&
            Number.isFinite(Date.parse(o.expires)))) &&
        validCompanyData(o.profile),
    )
  );
}
export type Panel =
  | 'home'
  | 'jobs'
  | 'people'
  | 'history'
  | 'team'
  | 'edit'
  | 'members'
  | 'website'
  | 'newJob';
export type Usage = {
  provisioned: boolean;
  limit: number | null;
  used: number;
  active: number;
  slots: number | null;
  expires: string | null;
};
export function capacity(
  team: Organization,
  usage: Usage | undefined,
  allocationExpired: boolean,
) {
  if (team.state !== 'approved' || !team.expires) return 'unverified';
  if (team.role === 'viewer') return 'readonly';
  if (team.role !== 'owner' || !usage) return 'unknown';
  if (usage.provisioned === false) {
    if (usage.expires === null) return 'none';
    return typeof usage.expires === 'string' &&
      Number.isFinite(Date.parse(usage.expires)) &&
      allocationExpired
      ? 'expired'
      : 'unknown';
  }
  if (usage.provisioned !== true || typeof usage.expires !== 'string')
    return 'unknown';
  if (
    !usage.expires ||
    !Number.isFinite(Date.parse(usage.expires)) ||
    ![usage.limit, usage.used, usage.active, usage.slots].every(
      (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0,
    )
  )
    return 'unknown';
  if (allocationExpired) return 'expired';
  if (usage.used >= usage.limit!) return 'empty';
  if (usage.active >= usage.slots!) return 'full';
  return 'ready';
}
export function canOpen(panel: Panel, team: Organization, stages: number[]) {
  if (panel === 'home' || panel === 'team') return true;
  if (panel === 'edit')
    return (
      team.role === 'owner' &&
      !['disabled', 'pending', 'unavailable'].includes(team.state)
    );
  if (team.state !== 'approved') return false;
  if (panel === 'website') return team.companySite===true;
  if (team.role==='viewer'&&team.companyWritable===true) return false;
  if (panel === 'newJob')
    return team.role !== 'viewer' && stages.includes(8) && stages.includes(11);
  if (panel === 'members')
    return team.role === 'owner' || team.role === 'admin';
  if (panel === 'history') return team.role !== 'viewer' && stages.includes(10);
  return stages.includes(8) && (panel === 'people' || stages.includes(11));
}

export function discard(t: Text) {
  return (
    !document.querySelector('.enterprise-shell [data-editing="true"]') ||
    window.confirm(t('放弃未保存的修改？', 'Discard unsaved edits?'))
  );
}
