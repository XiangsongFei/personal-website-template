// Only explicit job requirements. No free-text biographies or identity attributes.
export const dimensions = ['roles', 'skills', 'cities', 'type'] as const;
export type Dimension = (typeof dimensions)[number];
export type Criterion = Dimension | 'years';
export const labels: Record<Criterion, [string, string]> = {
  roles: ['岗位方向', 'Roles'],
  skills: ['工作技能', 'Skills'],
  cities: ['意向工作地', 'Preferred locations'],
  type: ['工作类型', 'Work type'],
  years: ['相关经验参考年限', 'Experience reference (years)'],
};
type Term = [string, string, ...string[]];
export const terms: Record<Dimension, Record<string, Term>> = {
  roles: {
    frontend: ['前端工程师', 'Frontend', '前端', 'front end', 'front-end'],
    backend: ['后端工程师', 'Backend', '后端', 'back end', 'back-end'],
    analyst: ['数据分析师', 'Analyst', 'data analyst'],
    designer: ['设计师', 'Designer'],
    product: ['产品经理', 'Product manager'],
    intern: ['实习生', 'Intern'],
    engineer: ['工程师', 'Engineer'],
  },
  skills: {
    react: ['React', 'React', 'reactjs'],
    sql: ['SQL', 'SQL'],
    python: ['Python', 'Python'],
    typescript: ['TypeScript', 'TypeScript', 'ts'],
    java: ['Java', 'Java'],
    go: ['Go', 'Go', 'golang'],
    figma: ['Figma', 'Figma'],
    css: ['CSS', 'CSS'],
    cpp: ['C++', 'C++'],
    rust: ['Rust', 'Rust'],
    node: ['Node.js', 'Node.js', 'nodejs'],
    excel: ['Excel', 'Excel'],
    analysis: ['数据分析', 'Data analysis'],
    design: ['产品设计', 'Product design'],
  },
  cities: {
    shanghai: ['上海', 'Shanghai'],
    beijing: ['北京', 'Beijing'],
    shenzhen: ['深圳', 'Shenzhen'],
    hangzhou: ['杭州', 'Hangzhou'],
    guangzhou: ['广州', 'Guangzhou'],
    singapore: ['新加坡', 'Singapore'],
    hongkong: ['香港', 'Hong Kong'],
    london: ['伦敦', 'London'],
    tokyo: ['东京', 'Tokyo'],
  },
  type: {
    full: ['全职', 'Full-time', 'full time'],
    part: ['兼职', 'Part-time', 'part time'],
    internship: ['实习', 'Internship'],
    contract: ['合同', 'Contract'],
  },
};
export type Criteria = Record<Dimension, string[]> & {
  years: number | null;
  skillMode?: 'any' | 'all';
};
export const empty = (): Criteria => ({
  roles: [],
  skills: [],
  cities: [],
  type: [],
  years: null,
});
export function valid(value: unknown): value is Criteria {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const spec = value as Criteria;
  return (
    Object.keys(spec).length === (Object.hasOwn(spec, 'skillMode') ? 6 : 5) &&
    (!Object.hasOwn(spec, 'skillMode') ||
      spec.skillMode === 'any' ||
      spec.skillMode === 'all') &&
    dimensions.every(
      (k) =>
        Array.isArray(spec[k]) &&
        spec[k].length <= 10 &&
        new Set(spec[k]).size === spec[k].length &&
        spec[k].every(
          (c) => typeof c === 'string' && Object.hasOwn(terms[k], c),
        ),
    ) &&
    (spec.years === null ||
      (Number.isInteger(spec.years) && spec.years >= 0 && spec.years <= 30)) &&
    Boolean(spec.roles.length || spec.skills.length)
  );
}
export type Job = {
  name?: string;
  id: string;
  revision: number;
  spec: Criteria;
  updated: string;
};
export type Match = {
  id: string;
  revision: number;
  facts: Criteria;
  contact: boolean;
};
export type Page = { items: Match[]; more: boolean };
export type Organization = {
  id: string;
  role: string;
  profile: { zh: string; en: string };
  status: string;
};
