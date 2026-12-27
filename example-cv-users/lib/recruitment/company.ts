// Display strings, never a verification decision. No company name, URL or
// user-submitted field can grant organization privileges.
export const companyKeys = [
  'zh',
  'en',
  'city',
  'industry',
  'size',
  'website',
  'about',
  'responsibility',
] as const;
export type CompanyKey = (typeof companyKeys)[number];
export type CompanyData = Partial<Record<CompanyKey, string>>;
export const safeDomain = (v: string) =>
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\/?$/.test(
    v,
  ) && !/\.(internal|local|localhost|lan|test|onion|example)\/?$/.test(v);
export function validCompanyData(value: unknown): value is CompanyData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, s]) =>
      companyKeys.some((k) => k === key) &&
      typeof s === 'string' &&
      s.length > 0 &&
      s.trim() === s &&
      s.length <= (key === 'about' || key === 'responsibility' ? 400 : 100) &&
      !/[\p{Cf}@\p{Cs}\p{Cc}]/u.test(s) &&
      (key === 'website'
        ? safeDomain(s)
        : !/(?:\d[ .+-]*){7}|https?:|www\.|微信|手机|电话|邮箱/iu.test(
            s.normalize('NFKC'),
          )),
  );
}
