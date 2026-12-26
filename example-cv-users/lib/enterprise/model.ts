export const companyFields = {
  zh: ['企业中文名', 'Chinese name'],
  en: ['企业英文名', 'English name'],
  city: ['所在城市', 'City'],
  industry: ['行业', 'Industry'],
  size: ['企业规模', 'Company size'],
  about: ['企业简介', 'About'],
  website: [
    '官网（选填，仅限 .example.invalid）',
    'Website (optional, .example.invalid)',
  ],
  responsibility: ['招聘负责人身份说明', 'Recruiting responsibility'],
} as const;
export const keys = Object.keys(
  companyFields,
) as (keyof typeof companyFields)[];
export type Company = Record<keyof typeof companyFields, string>;
export const roles = ['ADMIN', 'HR', 'VIEWER'] as const;
export type Role = (typeof roles)[number] | 'OWNER';
export type Org = {
  reason: string | null;
  id: string;
  revision: number;
  profile: Company;
  status: string;
  expires: string | null;
  role: Role;
  members: { tag: string; role: Role }[];
  invitations: { tag: string; role: Role; state: string }[];
};
export type Ticket = {
  org: string;
  profile: Company;
  id: string;
  role: Role;
  revision: number;
  state: string;
  expires: string;
};
export type Home = {
  tag: string;
  orgs: Org[];
  incoming: Ticket[];
  queue: Ticket[];
  requests: Ticket[];
};
export type LicenseReference = { id: string; state: 'unavailable' };
export function validCompany(p: Company) {
  return (
    keys.every(
      (k) =>
        typeof p[k] === 'string' &&
        p[k].length <= (k === 'about' || k === 'responsibility' ? 800 : 120) &&
        !/[\p{Cc}\p{Cf}@]/u.test(p[k].replaceAll('\n', '')),
    ) &&
    !!(p.zh.trim() || p.en.trim()) &&
    (!p.website ||
      /^https:\/\/[a-z0-9-]+\.example\.invalid\/?$/.test(p.website))
  );
}
