'use client';
import { QueueFilters, useQueueFilter } from './staff-queue';
import { CompanyProfile } from './team';
import {
  type CompanyData,
  validCompanyData,
} from '../../../lib/recruitment/company';
import { uuid } from '../../../lib/business/protocol.mjs';
import { useState } from 'react';
import { feedback, useText } from '../talent/shared';
import { useRead, type API } from './use-api';
export function ReviewQueue({ api, retry }: { api: API; retry?: () => void }) {
  const t = useText();
  const filter = useQueueFilter();
  const { data, error: readError } = useRead<Application[]>(api, {
    op: 'reviewQueue',
  });
  const valid =
    data === undefined ||
    (Array.isArray(data) &&
      data.every(
        (row) =>
          row &&
          uuid(row.org) &&
          Number.isSafeInteger(row.revision) &&
          row.revision > 0 &&
          typeof row.name === 'string' &&
          validCompanyData(row.profile),
      ));
  const error = valid ? readError : new Error('invalid-queue');
  return (
    <section>
      <h2>{t('独立审核队列', 'Verification queue')}</h2>
      {error ? (
        <p role="alert">
          {api.staff
            ? t(
                '审核队列加载失败，请重新检查。',
                'Applications could not be loaded. Retry to check again.',
              )
            : feedback(error, t)}{' '}
          {retry && (
            <button type="button" onClick={retry}>
              {t('重新检查', 'Retry')}
            </button>
          )}
        </p>
      ) : !data && retry ? (
        <p role="status">{t('正在读取申请…', 'Loading applications…')}</p>
      ) : data?.length === 0 ? (
        <p>{t('暂无待审申请。', 'No pending applications.')}</p>
      ) : (
        data && (
          <>
            {api.staff && (
              <QueueFilters
                filter={filter}
                count={data.filter((o) => filter.matches(o.name)).length}
                total={data.length}
              />
            )}
            {data.map((o) => (
              <ApplicationCard
                key={o.org + ':' + o.revision}
                api={api}
                o={o}
                hidden={!filter.matches(o.name)}
              />
            ))}
          </>
        )
      )}
    </section>
  );
}

// Keep each rejection draft only for the lifetime of that verified revision.
type Application = { org: string; name: string; revision: number; profile: CompanyData };
function ApplicationCard({
  api,
  o,
  hidden,
}: {
  api: API;
  o: Application;
  hidden: boolean;
}) {
  const t = useText();
  const [reason, edit] = useState('');
  return (
    <article className="s8-card" hidden={hidden}>
      <h3>
        {o.name} · v{o.revision}
      </h3>
      <CompanyProfile data={o.profile} />
      {!api.staff && (
        <p>
          {t(
            '请在核实组织与申请人资格后操作。',
            'Verify the organization and the applicant before deciding.',
          )}
        </p>
      )}
      <label>
        {t('驳回原因', 'Reason for rejection')}
        <textarea
          value={reason}
          maxLength={240}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button
        disabled={!reason.trim()}
        onClick={() => {
          if (window.confirm(t('确认驳回？', 'Reject this application?')))
            void api.run({
              op: 'reject',
              org: o.org,
              revision: o.revision,
              human: true,
              reason,
            });
        }}
      >
        {t('驳回', 'Reject')}
      </button>
      <button
        className={api.staff ? 's8-primary' : undefined}
        onClick={() => {
          if (
            window.confirm(
              t(
                '已独立核实，批准此版本？',
                'Approve this independently verified revision?',
              ),
            )
          )
            void api.run({
              op: 'approve',
              org: o.org,
              revision: o.revision,
              human: true,
            });
        }}
      >
        {t('已核实并批准', 'Verify and approve')}
      </button>
    </article>
  );
}
