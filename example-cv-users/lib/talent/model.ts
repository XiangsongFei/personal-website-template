export const labels = {
  roles: ['期望岗位', 'Target roles'],
  cities: ['意向城市', 'Cities'],
  type: ['工作类型', 'Work type'],
  industry: ['行业', 'Industry'],
  remote: ['远程偏好', 'Remote preference'],
  availability: ['到岗时间', 'Availability'],
  status: ['求职状态', 'Job search'],
  years: ['工作年限', 'Years of experience'],
  name: ['显示姓名', 'Full name'],
  title: ['职业标题', 'Headline'],
  summary: ['职业摘要', 'Summary'],
  skills: ['技能', 'Skills'],
  languages: ['语言', 'Languages'],
  education: ['教育概况', 'Education'],
  experience: ['工作经历', 'Experience'],
  projects: ['项目', 'Projects'],
  website: ['个人网站', 'Website'],
} as const;
export type Field = keyof typeof labels;
export const fields = Object.keys(labels) as Field[];
export type Values = Partial<Record<Field, string>>;
export type Source = {
  key: Field;
  text: string;
  section: string;
  revision: number;
};
export type Draft = {
  values: Values;
  show: Field[];
  sources: Record<string, number>;
};
export type Profile = {
  site: string;
  status: 'NOT_JOINED' | 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'WITHDRAWN';
  revision: number;
  draft: Draft | null;
  updated: string | null;
  withdrawn: string | null;
  published: string | null;
  confirmed: number | null;
  fields: Values | null;
  search: boolean;
  contact: boolean;
  source: Record<string, number>;
  simulator: boolean;
};
export type Hit = {
  saved?: boolean;
  id: string;
  fields: Values;
  contact: boolean;
  revision: number;
  updated: string;
};
export const empty: Draft = { values: {}, show: [], sources: {} };
export const split = (s: string) =>
  s
    .split(/[,，、]/)
    .map((x) => x.trim())
    .filter(Boolean);
export const options: Partial<Record<Field, string[]>> = {
  type: [
    '全职',
    '实习',
    '兼职',
    '合同',
    'Full-time',
    'Internship',
    'Part-time',
    'Contract',
  ],
  remote: ['现场', '混合', '远程', 'On-site', 'Hybrid', 'Remote'],
  status: [
    '在看机会',
    '积极求职',
    '暂不考虑',
    'Open',
    'Seeking',
    'Unavailable',
  ],
  availability: [
    '立即',
    '两周内',
    '一个月内',
    '协商',
    'Now',
    '2 weeks',
    '1 month',
    'Flexible',
  ],
  skills: [
    'React',
    'SQL',
    'Python',
    'TypeScript',
    'Java',
    'Go',
    'Figma',
    'CSS',
    'C++',
    'Rust',
    'Node.js',
    'Excel',
    '设计',
    '数据分析',
    '产品设计',
  ],
  roles: [
    '前端工程师',
    '后端工程师',
    '数据分析师',
    '产品经理',
    '设计师',
    'Frontend',
    'Backend',
    'Designer',
    'Analyst',
    'Engineer',
    'Intern',
  ],
  cities: [
    '上海',
    '北京',
    '深圳',
    '杭州',
    '广州',
    '新加坡',
    '香港',
    'Shanghai',
    'Beijing',
    'Shenzhen',
    'Singapore',
    'London',
    'Tokyo',
  ],
  industry: [
    '科技',
    '教育',
    '设计',
    '金融',
    'Tech',
    'Education',
    'Design',
    'Finance',
  ],
  languages: ['中文', '英语', '日语', 'Chinese', 'English', 'Japanese'],
};
export const limit = (k: Field) =>
  ['summary', 'education', 'experience', 'projects'].includes(k)
    ? 1200
    : k === 'name'
      ? 80
      : 240;
export function projection(d: Draft): Values {
  return Object.fromEntries(
    d.show.filter((k) => d.values[k]?.trim()).map((k) => [k, d.values[k]]),
  );
}
export function review(d: Draft) {
  const shown = projection(d);
  if (!shown.title && !shown.roles && !shown.skills) return 'incomplete';
  for (const key of Object.keys(shown) as Field[]) {
    const text = shown[key]!.normalize('NFKC');
    if (key === 'website') {
      if (
        !/^https:\/\/[a-z][a-z0-9-]{1,46}[a-z0-9]\.sites\.example\.test\/?$/.test(
          text,
        )
      )
        return 'link';
      continue;
    }
    if (
      /@|https?:|www\.|[\w-]+\.[a-z]{2,}\b|(?:\d[\s().+-]*){7}|微信|手机|电话|whatsapp|telegram|linkedin|\p{Cf}/iu.test(
        text.replaceAll('Node.js', 'NodeJS'),
      )
    )
      return 'privacy';
  }
  // Anonymous publication is deliberately restricted to controlled vocabulary.
  if (!shown.name) {
    for (const key of Object.keys(shown) as Field[]) {
      if (key === 'years') continue;
      const list = options[key === 'title' ? 'roles' : key];
      if (!list || !split(shown[key]!).every((word) => list.includes(word)))
        return 'anonymous';
    }
  }
  return null;
}
export function missing(v: Values) {
  return (
    [
      'summary',
      'roles',
      'skills',
      'education',
      'experience',
      'cities',
    ] as Field[]
  ).filter((k) => !v[k]?.trim() && !(k === 'experience' && v.projects?.trim()));
}

export function validYears(filters: { min?: unknown; max?: unknown }) {
  const bounds = [filters.min, filters.max].map((x) =>
    x === undefined
      ? ''
      : typeof x === 'string'
        ? x.normalize('NFKC').trim()
        : 'invalid',
  );
  return (
    bounds.every((x) => x === '' || /^(?:[0-9]|[1-6]\d|70)$/.test(x)) &&
    (!bounds[0] || !bounds[1] || Number(bounds[0]) <= Number(bounds[1]))
  );
}
