// Synthetic records only. Never derives examples from an existing workspace.
import { randomUUID } from 'node:crypto';
import { jsonSQL } from '../s5/postgres-repository.mjs';
import { review } from '../../lib/talent/model.ts';
export function samples(count) {
  return Array.from({ length: count }, (_, i) => {
    const status = ['DRAFT', 'PAUSED', 'WITHDRAWN'][(i * 5) % 11] ?? 'ACTIVE';
    const anonymous = i % 5 === 0;
    const roles = [
      'Frontend',
      '数据分析师',
      '设计师',
      'Backend',
      '产品经理',
      'Intern',
    ][i % 6];
    const values = {
      roles,
      cities: i % 2 ? '上海, Singapore' : '北京, 深圳',
      skills: ['React, TypeScript', 'Python, SQL', 'Figma', 'Go, SQL'][i % 4],
      languages: i % 3 ? '中文, English' : 'English',
      type: i % 6 === 5 ? '实习' : '全职',
      years: String(i % 6 === 5 ? 0 : i % 13),
      remote: i % 2 ? '远程' : '混合',
      industry: ['Tech', '设计', '金融'][i % 3],
      availability: i % 2 ? '立即' : '两周内',
      status: i % 2 ? 'Open' : '积极求职',
    };
    if (!anonymous)
      Object.assign(values, {
        name: '云杉 ' + (i % 23),
        title: roles + (i % 13 ? '' : ' · Studio'.repeat(20)),
        summary:
          i % 17
            ? '合成项目组 · Sample portfolio ' + i
            : '合成项目经历 '.repeat(135),
        education: '虚构学院',
        experience: '示例工作室',
        projects: '微光地图',
      });
    const draft =
      status === 'DRAFT'
        ? { values: {}, show: [], sources: {} }
        : { values, show: Object.keys(values), sources: {} };
    if (status === 'ACTIVE' && review(draft)) throw Error('Invalid seed');
    return { site: randomUUID(), owner: randomUUID(), status, draft };
  });
}
export async function seed(db, count) {
  const rows = samples(count);
  await db.sql(`BEGIN;
 CREATE TEMP TABLE synthetic ON COMMIT DROP AS SELECT *,clock_timestamp()-interval '1 day' stamp
 FROM jsonb_to_recordset(${jsonSQL(rows)}) x(site uuid,owner uuid,status text,draft jsonb);
 INSERT INTO site_data.sites(id,owner_auth_user_id) SELECT site,owner FROM synthetic;
 INSERT INTO talent.profiles(site_id,owner_id,status,revision,draft,confirmed,changed)
 SELECT site,owner,status,1,draft,CASE WHEN status='ACTIVE' THEN 1 END,stamp FROM synthetic;
 INSERT INTO talent.events SELECT site,1,gen_random_uuid(),sha256(convert_to(site::text,'UTF8')),'fixture',status,stamp,
 ARRAY(SELECT jsonb_object_keys(draft->'values')),status='ACTIVE',false FROM synthetic;
 INSERT INTO talent.versions SELECT site,1,draft->'values',true,false,stamp FROM synthetic WHERE status='ACTIVE';
 INSERT INTO talent.projection SELECT id,site_id,1,p.draft->'values',false,stamp FROM talent.profiles p JOIN synthetic s ON s.site=p.site_id WHERE s.status='ACTIVE';
 COMMIT; ANALYZE talent.projection;`);
}
