import { labels as talentLabels, limit } from '../talent/model.ts';

export const preferences = {
  industry: {
    tech: ['科技', 'Technology'],
    design: ['设计', 'Design'],
    edu: ['教育', 'Education'],
    finance: ['金融', 'Finance'],
  },
  languages: {
    zh: ['中文', 'Chinese'],
    en: ['英语', 'English'],
    ja: ['日语', 'Japanese'],
  },
  remote: {
    onsite: ['现场', 'On-site'],
    hybrid: ['混合', 'Hybrid'],
    remote: ['远程', 'Remote'],
  },
  availability: {
    now: ['立即', 'Now'],
    fortnight: ['两周内', 'Two weeks'],
    month: ['一个月内', 'One month'],
    flexible: ['协商', 'Flexible'],
  },
  status: {
    open: ['在看机会', 'Open'],
    seeking: ['积极求职', 'Seeking'],
    unavailable: ['暂不考虑', 'Unavailable'],
  },
} as const;
export type Preference = keyof typeof preferences;
export const textKeys = [
  'name',
  'title',
  'summary',
  'education',
  'experience',
  'projects',
] as const;
export type TextKey = (typeof textKeys)[number];
export const sourceMap = {
  profile: 'name',
  introduction: 'summary',
  education: 'education',
  experience: 'experience',
  projects: 'projects',
  skills: 'skills',
} as const;
export type Section = keyof typeof sourceMap;
export const preferenceKeys = Object.keys(preferences) as Preference[];
export const detailKeys = [...textKeys, ...preferenceKeys] as const;
export type Details = Partial<
  Record<TextKey, string> & Record<Preference, string[]>
>;
export type Sources = Partial<Record<Section, number>>;
export type PublicLink = { url: string; revision: number };
export type Attribute = (typeof detailKeys)[number];
export const labels: Record<
  keyof typeof talentLabels,
  readonly [string, string]
> = talentLabels;
export function validDetails(raw: unknown): raw is Details {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  return Object.entries(raw).every(([k, v]) => {
    if (textKeys.some((key) => k === key))
      return (
        typeof v === 'string' &&
        v === v.trim() &&
        v.length > 0 &&
        v.length <= limit(k as TextKey) &&
        !/[\p{Cf}\p{Cs}\p{Cc}]/u.test(v.replace(/[\n\t]/g, ''))
      );
    return (
      Object.hasOwn(preferences, k) &&
      Array.isArray(v) &&
      v.length > 0 &&
      v.length <= 4 &&
      v.length === new Set(v).size &&
      v.every(
        (code) =>
          typeof code === 'string' &&
          Object.hasOwn(preferences[k as Preference], code),
      ) &&
      (!['status', 'availability'].includes(k) || v.length === 1)
    );
  });
}
export function validSources(raw: unknown): raw is Sources {
  return (
    !!raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    Object.entries(raw).every(
      ([k, v]) =>
        Object.hasOwn(sourceMap, k) && Number.isSafeInteger(v) && v > 0,
    )
  );
}
export function safeText(s: string) {
  const value = s.normalize('NFKC').replaceAll('Node.js', 'NodeJS');
  return !/[@\p{Cf}]|https?:|www\.|[\w-]+\.[a-z]{2,}\b|(?:\p{N}[\s.()+-]*){7}|微信|手机|电话|邮箱|whatsapp|telegram|linkedin|wechat/iu.test(
    value,
  );
}
export function reviewDetails(d: Details, link?: PublicLink) {
  if (!d.name && (textKeys.some((k) => !!d[k]) || link)) return 'anonymous';
  if (textKeys.some((k) => d[k] && !safeText(d[k]!))) return 'privacy';
  return null;
}
export function validPublicLink(value: unknown): value is PublicLink {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const link = value as PublicLink;
  return (
    Object.keys(link).length === 2 &&
    Number.isSafeInteger(link.revision) &&
    link.revision > 0 &&
    typeof link.url === 'string' &&
    /^https:\/\/(?:[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example-cv\.com|sites\.example-cv\.com\/[a-z][a-z0-9-]{1,46}[a-z0-9])$/.test(
      link.url,
    )
  );
}
