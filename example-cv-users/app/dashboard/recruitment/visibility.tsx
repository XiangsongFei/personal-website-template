'use client';
import { feedback, useText } from '../talent/shared';
import { useMutation, useRead, type API } from './use-api';
import './visibility.css';

type ProfileStatus = { state: string; contact: boolean; saved: boolean };

export function Visibility({ api, active, contact, invitations }: {
  api: API;
  active: boolean;
  contact: boolean;
  invitations: boolean;
}) {
  const t = useText();
  const permitted = active && contact && invitations;
  const preference = useRead<{ accepting: boolean }>(
    api, permitted ? { op: 'invitationPreference' } : null,
  );
  const receiving = permitted && !preference.error && preference.data?.accepting === true;
  const unknown = permitted && (preference.error || !preference.data);
  return (
    <dl className="job-visibility">
      <div>
        <dt>{t('企业能否找到我', 'Can teams find me?')}</dt>
        <dd data-visible={active}>{active ? t('已认证企业可检索', 'Verified teams only') : t('不可检索', 'Not searchable')}</dd>
      </div>
      <div>
        <dt>{t('企业能否邀请我', 'Can teams invite me?')}</dt>
        <dd data-invites={unknown ? 'unknown' : receiving}>
          {unknown ? preference.error ? t('暂无法核对', 'Unavailable') : t('核对中…', 'Checking…')
            : receiving ? t('可发站内邀请', 'In-app only')
            : permitted ? t('已停止接收', 'Reception paused') : t('不可邀请', 'Invitations disabled')}
        </dd>
      </div>
    </dl>
  );
}

export function JobHome({ scope, stages, enterprise }: {
  scope: string;
  stages: number[];
  enterprise: boolean;
}) {
  const t = useText();
  const api = useMutation(scope);
  const { data, error } = useRead<ProfileStatus>(api, stages.includes(8) ? { op: 'visibility' } : null);
  const active = data?.state === 'active';
  return (
    <section className="job-home" aria-labelledby="dashboard-careers-title">
      <header>
        <h1 id="dashboard-careers-title">{t('求职中心', 'Job search')}</h1>
        {enterprise && <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise workspace')} →</a>}
      </header>
      {api.paused || error ? (
        <div role="alert">
          {api.paused ? t('已暂停刷新', 'Updates paused') : feedback(error!, t)}
          <button className="dashboard-action" onClick={api.resume}>{t('重新核对', 'Check again')}</button>
        </div>
      ) : data ? (
        <>
          <Visibility api={api} active={active} contact={data.contact} invitations={stages.includes(10)} />
          <p>{active ? t('企业只能看到你确认过的版本。', 'Only your approved version is shared.')
            : data.saved ? t('已有私人草稿。预览并确认后才会展示。', 'Your saved draft stays private until you approve its preview.')
            : t('默认不公开。简历和个人网站不会自动加入人才库。', 'Private by default. Your résumé and site are never added automatically.')}</p>
        </>
      ) : stages.includes(8) && <p role="status">{t('正在核对授权…', 'Checking consent…')}</p>}
      <nav aria-label={t('个人求职', 'Personal job search')}>
        <a className="dashboard-action dashboard-action-primary" href="/dashboard/recruitment">
          {active ? t('查看企业看到的资料', 'View what teams see')
            : data?.saved ? t('查看私人草稿', 'Review private draft')
            : data ? t('设置求职偏好', 'Set job preferences') : t('进入求职中心', 'Open job search')}
        </a>
        {stages.includes(10) && <a href="/dashboard/recruitment#invitations">{t('招聘邀请', 'Invitations')}</a>}
        {stages.includes(8) && stages.includes(11) && <a href="/dashboard/recruitment#comparison">{t('岗位对照', 'Compare jobs')}</a>}
        {stages.includes(13) && <a href="/dashboard/recruitment#help">{t('帮助', 'Help')}</a>}
      </nav>
    </section>
  );
}
