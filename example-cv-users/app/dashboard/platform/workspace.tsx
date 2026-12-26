'use client';
import { useState, type ReactNode } from 'react';
import { useText, feedback } from '../talent/shared';
import { useLive } from '../matching/live';
import { useResource, useCommand, type Input } from '../agent/client';
import {
  captions,
  type Plan,
  type Complaint,
  type Account,
  type Desk,
} from '../../../lib/platform/model';
import type { Organization } from '../../../lib/matching/model';
type Run = (cmd: Input) => Promise<{ id?: string; state?: string } | undefined>;
type Props = { scope: string; version: number; run: Run };
function useLabels() {
  const t = useText();
  return { t, label: (k: string) => (captions[k] ? t(...captions[k]) : k) };
}
function Confirm({
  run,
  cmd,
  children,
  id,
}: {
  run: Run;
  cmd: Input;
  children: ReactNode;
  id: string;
}) {
  const { t, label } = useLabels();
  const [category, reason] = useState('');
  const decision = [
    'freeze',
    'restore',
    'resolve',
    'configure',
    'disableOrg',
  ].includes(String(cmd.op));
  return (
    <>
      {decision && (
        <label>
          {t('操作理由', 'Decision reason')}
          <select
            data-reason={id}
            value={category}
            onChange={(e) => reason(e.target.value)}
          >
            <option value="">{t('选择理由', 'Select a reason')}</option>
            {['ACCESS', 'SAFETY', 'CONFIG', 'CASE'].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        disabled={decision && !category}
        type="button"
        data-op={id}
        onClick={() => {
          if (
            window.confirm(
              (decision
                ? label(String(cmd.op)) + ' · ' + label(category) + '\n'
                : '') +
                t(
                  '仅在本次合成演练中执行，确认继续？',
                  'Apply only in this synthetic rehearsal?',
                ),
            )
          ) {
            run({ ...cmd, human: true, ...(decision ? { category } : {}) });
            reason('');
          }
        }}
      >
        {children}
      </button>
    </>
  );
}
export function Platform({ scope }: { scope: string }) {
  const { t } = useLabels();
  const [tab, select] = useState('plans');
  const { data: identity, error } = useResource<{
    operations: boolean;
    reviewer: boolean;
  }>(scope, 'platform', { op: 'identity' });
  const { busy, pending, message, version, run } = useCommand(
    scope,
    'platform',
  );
  const props = { scope, run, version };
  return (
    <div className="s8 platform">
      <header>
        <small>EXAMPLE CV · {t('隔离沙盒', 'Isolated sandbox')}</small>
        <h1>{t('套餐与服务', 'Plans and support')}</h1>
        <p className="demo">
          {t(
            '价格、用量和订单均为虚构示例。没有真实支付、续费、发票或模型账单。',
            'Illustrative points and test orders only. No real payments, renewals, invoices or model charges.',
          )}
        </p>
        <div className="s8-row">
          <a href="/dashboard">{t('个人工作台', 'Personal dashboard')}</a>
          <a href="/dashboard/agent">{t('招聘助手', 'Recruiting assistant')}</a>
          <a href="/dashboard/enterprise">{t('企业工作台', 'Enterprise')}</a>
        </div>
      </header>
      {error ? (
        <p role="alert">{feedback(error, t)}</p>
      ) : !identity ? (
        <p>{t('核验身份…', 'Checking access…')}</p>
      ) : (
        <>
          <nav className="s8-row">
            <button
              data-tab="plans"
              aria-pressed={tab === 'plans'}
              onClick={() => select('plans')}
            >
              {t('套餐与用量', 'Plans & usage')}
            </button>
            <button
              data-tab="cases"
              aria-pressed={tab === 'cases'}
              onClick={() => select('cases')}
            >
              {t('举报与投诉', 'Reports & complaints')}
            </button>
            {identity.operations && (
              <button
                data-tab="desk"
                aria-pressed={tab === 'desk'}
                onClick={() => select('desk')}
              >
                {t('运营管理', 'Operations')}
              </button>
            )}
            {identity.reviewer && (
              <a href="/dashboard/enterprise">
                {t(
                  '进入独立认证审核队列',
                  'Open independent verification queue',
                )}
              </a>
            )}
          </nav>
          <p role="status">{message}</p>
          {pending && !busy && (
            <button data-retry onClick={() => run(pending)}>
              {t('用原请求核对', 'Reconcile original request')}
            </button>
          )}
          <fieldset disabled={busy || !!pending}>
            {tab === 'plans' ? (
              <Plans {...props} />
            ) : tab === 'cases' ? (
              <Support {...props} />
            ) : identity.operations ? (
              <Operations {...props} />
            ) : null}
          </fieldset>
        </>
      )}
    </div>
  );
}
function Plans({ scope, version, run }: Props) {
  const { t, label } = useLabels();
  const [org, choose] = useState('');
  const { data: teams, error: denied } = useLive<Organization[]>(scope, {
    action: 'spaces',
  });
  const args = org ? { org } : {};
  const { data: box, error } = useResource<Account>(
    scope,
    'platform',
    { op: 'summary', ...args },
    version,
  );
  const activePlan = box?.plans.find((p) => p.code === box.plan);
  const current = box?.orders.find((x) => x.current_order);
  const [practice, setPractice] = useState(false);
  return (
    <>
      <label>
        {t('权益归属', 'Plan scope')}
        <select
          data-plan-scope
          value={org}
          onChange={(e) => {
            choose(e.target.value);
            setPractice(false);
          }}
        >
          <option value="">{t('个人', 'Personal')}</option>
          {teams?.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.profile.zh, o.profile.en)} · {label(o.role)}
            </option>
          ))}
        </select>
      </label>
      {denied || error ? (
        <p role="alert">{feedback(error || denied, t)}</p>
      ) : !box || !activePlan ? (
        <p>{t('加载中…', 'Loading…')}</p>
      ) : (
        <>
          <section className="s8-overview">
            <h2 data-plan={box.plan}>
              {label(box.plan)}
              {box.state !== 'FREE' && <> · {label(box.state)}</>}
            </h2>
            {box.until && box.state !== 'FREE' && (
              <p>
                {t('示例期限', 'Demo term')} ·{' '}
                {new Date(box.until).toLocaleString()}
              </p>
            )}
            <p data-usage={box.units}>
              {t('本月模拟 AI 单位', 'Monthly mock AI units')} · {box.units} /{' '}
              {activePlan.allowance}
            </p>
            <p>
              {t('剩余单位', 'Units left')} ·{' '}
              {Math.max(activePlan.allowance - box.units, 0)}
              {org && (
                <>
                  {' '}
                  · {t('剩余活动任务名额', 'Task slots left')} ·{' '}
                  {Math.max(activePlan.slots - box.active, 0)}
                </>
              )}
            </p>
            {(box.units > activePlan.allowance ||
              box.active > activePlan.slots) && (
              <p role="alert">
                {t(
                  '当前超额。旧任务仍保留，请暂停超出的任务或等待额度重置。',
                  'Over limit. Existing tasks are retained. Pause excess tasks or wait for a quota reset.',
                )}
              </p>
            )}
            <progress
              value={Math.min(box.units, activePlan.allowance)}
              max={activePlan.allowance}
            />
            <p>
              {t('模拟成本点', 'Demo cost points')} · {box.points}
              {' · '}
              {t('实际模型费用', 'Actual model cost')} · 0
            </p>
            {org ? (
              <p>
                {t('活动任务', 'Active tasks')} · {box.active} /{' '}
                {activePlan.slots}
              </p>
            ) : (
              <>
                <button
                  data-op="practice"
                  onClick={async () => {
                    setPractice(false);
                    const result = await run({ op: 'practice' });
                    setPractice(result?.state === 'PRACTICED');
                  }}
                >
                  {t('模拟面试练习 · 1 单位', 'Mock interview prompt · 1 unit')}
                </button>
                {practice && box.units > 0 && (
                  <p>
                    {t(
                      '请用一个例子描述你如何验证项目结果。',
                      'Describe how you verified one project outcome.',
                    )}
                  </p>
                )}
              </>
            )}
            <p>
              {t(
                '降级立即恢复免费额度，已用量不清零，任务和历史订单保留。套餐不会授予企业认证。',
                'Downgrading applies free limits immediately. Usage, tasks and order history remain. Plans cannot grant verification.',
              )}
            </p>
            {box.manage && (
              <details>
                <summary>
                  {t('最近 20 次用量变动', 'Last 20 usage entries')}
                </summary>
                {!box.ledger.length && (
                  <p>{t('暂无用量。', 'No usage yet.')}</p>
                )}
                {box.ledger.map((row, i) => (
                  <p key={i}>
                    {new Date(row.created).toLocaleString()} ·{' '}
                    {label(row.operation)} · {row.units} {t('单位', 'units')} ·{' '}
                    {row.demo_points} {t('示例点', 'demo points')}
                  </p>
                ))}
              </details>
            )}
            {box.detail && (
              <details>
                <summary>{t('用量明细', 'Usage breakdown')}</summary>
                {box.detail.map((x) => (
                  <p key={x.operation}>
                    {label(x.operation)} · {x.calls} {t('次', 'calls')} ·{' '}
                    {x.points} {t('点', 'points')}
                  </p>
                ))}
              </details>
            )}
            {current && box.state === 'ACTIVE' && (
              <Confirm
                id="end"
                run={run}
                cmd={{ op: 'end', id: current.id, ...args }}
              >
                {t('期末结束', 'End at term')}
              </Confirm>
            )}
            {current && box.state === 'ENDING' && (
              <Confirm
                id="resume"
                run={run}
                cmd={{ op: 'resume', id: current.id, ...args }}
              >
                {t('恢复有效期', 'Keep active')}
              </Confirm>
            )}
            {current && box.plan !== 'free' && (
              <Confirm
                id="downgrade"
                run={run}
                cmd={{ op: 'downgrade', id: current.id, ...args }}
              >
                {t('立即降为免费', 'Downgrade to free')}
              </Confirm>
            )}
          </section>
          {!box.manage && (
            <p>
              {t(
                '仅企业所有者可管理模拟订单。',
                'Only the organization owner can manage test orders.',
              )}
            </p>
          )}
          <div className="tiers">
            {box.plans.map((plan) => (
              <article
                className="s8-card"
                key={plan.code}
                data-tier={plan.code}
              >
                <h2>{label(plan.code)}</h2>
                <strong>
                  {plan.price} {t('示例点 / 30 天', 'demo points / 30 days')}
                </strong>
                <p>
                  {plan.allowance} {t('模拟单位 / 月', 'mock units / month')}
                </p>
                {org && (
                  <p>
                    {plan.slots} {t('个活动任务', 'active tasks')}
                  </p>
                )}
                <p>
                  {plan.breakdown
                    ? t('含用量明细', 'Includes breakdown')
                    : t('基础用量统计', 'Usage summary')}
                </p>
                {box.manage &&
                  plan.price > 0 &&
                  plan.code !== box.plan &&
                  !box.orders.some((o) => o.state === 'PENDING') && (
                    <Confirm
                      id="order"
                      run={run}
                      cmd={{
                        op: 'order',
                        plan: plan.code,
                        planRevision: plan.revision,
                        ...args,
                      }}
                    >
                      {t('创建模拟订单', 'Create demo order')}
                    </Confirm>
                  )}
              </article>
            ))}
          </div>
          {box.manage && (
            <section>
              <h2>{t('模拟订单', 'Demo orders')}</h2>
              <p>
                {t(
                  '最多 25 条，包含当前套餐来源订单。状态自动刷新。',
                  'Up to 25 orders including the current subscription. Automatically refreshed.',
                )}
              </p>
              {!box.orders.length && <p>{t('暂无订单。', 'No orders.')}</p>}
              {box.orders.map((order) => (
                <div
                  className="platform-row"
                  key={order.id}
                  data-order={order.state}
                >
                  <strong>
                    {label(order.plan)} · {order.amount} · {label(order.state)}
                  </strong>
                  <p>
                    {order.id.slice(0, 8)} ·{' '}
                    {new Date(order.created).toLocaleString()}
                  </p>
                  <details>
                    <summary>{t('订单详情', 'Order details')}</summary>
                    <p>
                      {t('报价版本', 'Quote version')} · v{order.quote_version}
                    </p>
                    {order.paid_at && (
                      <p>
                        {t('模拟支付时间', 'Simulated payment')} ·{' '}
                        {new Date(order.paid_at).toLocaleString()}
                      </p>
                    )}
                    {order.refunded_at && (
                      <p>
                        {t('模拟退款时间', 'Simulated refund')} ·{' '}
                        {new Date(order.refunded_at).toLocaleString()}
                      </p>
                    )}
                  </details>
                  {order.state === 'PENDING' && (
                    <>
                      <Confirm
                        run={run}
                        id="pay"
                        cmd={{ op: 'pay', id: order.id, ...args }}
                      >
                        {t('模拟支付', 'Simulate payment')}
                      </Confirm>
                      <Confirm
                        run={run}
                        id="void"
                        cmd={{ op: 'void', id: order.id, ...args }}
                      >
                        {t('作废订单', 'Void')}
                      </Confirm>
                    </>
                  )}
                  {order.state === 'PAID' && (
                    <Confirm
                      run={run}
                      id="refund"
                      cmd={{ op: 'refund', id: order.id, ...args }}
                    >
                      {t('模拟退款', 'Simulate refund')}
                    </Confirm>
                  )}
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </>
  );
}
function Support({ scope, version, run }: Props) {
  const { t, label } = useLabels();
  const [subject, setSubject] = useState('CONTACT'),
    [details, edit] = useState('');
  const { data, error } = useResource<Complaint[]>(
    scope,
    'platform',
    { op: 'cases' },
    version,
  );
  return (
    <section>
      <h2>{t('提交举报或投诉', 'Report a concern')}</h2>
      <label>
        {t('类别', 'Topic')}
        <select value={subject} onChange={(e) => setSubject(e.target.value)}>
          {['CONTACT', 'COMPANY', 'ACCESS', 'BILLING', 'OTHER'].map((key) => (
            <option value={key} key={key}>
              {label(key)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t(
          '仅输入虚构说明，不填真实身份或联系方式。',
          'Fictional details only. No personal or contact information.',
        )}
        <textarea
          name="details"
          maxLength={500}
          value={details}
          rows={4}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button
        data-op="report"
        disabled={!details.trim()}
        onClick={async () => {
          if (await run({ op: 'report', subject, details })) edit('');
        }}
      >
        {t('提交人工处理', 'Submit for human review')}
      </button>
      {error && <p role="alert">{feedback(error, t)}</p>}
      {data?.map((x) => (
        <div key={x.id} className="platform-row" data-case={x.state}>
          <strong>
            {label(x.subject)} · {label(x.state)}
          </strong>
          <p>{x.details}</p>
          <p>{x.response}</p>
        </div>
      ))}
    </section>
  );
}
function Case({ item, run }: { item: Complaint; run: Run }) {
  const { t, label } = useLabels();
  const [response, edit] = useState('');
  return (
    <article className="platform-row">
      <strong>
        {label(item.subject)} · {label(item.state)}
      </strong>
      <p>{item.details}</p>
      {['OPEN', 'REVIEW'].includes(item.state) ? (
        <>
          <label>
            {t('人工处理意见', 'Reviewer response')}
            <textarea
              name="response"
              value={response}
              onChange={(e) => edit(e.target.value)}
              maxLength={500}
            />
          </label>
          {response.trim() &&
            ['REVIEW', 'RESOLVED', 'DISMISSED'].map((state) => (
              <Confirm
                key={state}
                run={run}
                id={state}
                cmd={{
                  op: 'resolve',
                  id: item.id,
                  revision: item.revision,
                  state,
                  response,
                }}
              >
                {label(state)}
              </Confirm>
            ))}
        </>
      ) : (
        <p>{item.response}</p>
      )}
    </article>
  );
}
function Config({ item, run }: { item: Plan; run: Run }) {
  const { t, label } = useLabels();
  const [form, set] = useState(item);
  return (
    <details>
      <summary>
        {label(item.code)} · v{item.revision}
      </summary>
      {(['price', 'allowance', 'slots', 'unit_points'] as const).map(
        (key, i) => (
          <label key={key}>
            {
              [
                t('示例价', 'Demo price'),
                t('月额度', 'Monthly units'),
                t('并发任务', 'Concurrent tasks'),
                t('模拟成本点', 'Points per unit'),
              ][i]
            }
            <input
              type="number"
              disabled={key === 'price' && item.code === 'free'}
              value={form[key]}
              onChange={(e) => set({ ...form, [key]: Number(e.target.value) })}
            />
          </label>
        ),
      )}
      <Confirm
        id="configure"
        run={run}
        cmd={{
          op: 'configure',
          plan: item.code,
          revision: item.revision,
          price: form.price,
          allowance: form.allowance,
          slots: form.slots,
          unitPoints: form.unit_points,
        }}
      >
        {t('保存示例参数', 'Apply demo values')}
      </Confirm>
    </details>
  );
}
function Operations({ scope, version, run }: Props) {
  const { t, label } = useLabels();
  const { data, error } = useResource<Desk>(
    scope,
    'platform',
    { op: 'desk' },
    version,
  );
  if (error) return <p role="alert">{feedback(error, t)}</p>;
  if (!data) return <p>{t('加载中…', 'Loading…')}</p>;
  return (
    <>
      <h2>{t('平台运营', 'Platform operations')}</h2>
      <nav className="s8-row">
        <a href="#ops-cases">{t('工单', 'Cases')}</a>
        <a href="#ops-accounts">{t('账号', 'Accounts')}</a>
        <a href="#ops-org">{t('企业', 'Companies')}</a>
        <a href="#ops-history">{t('历史', 'History')}</a>
      </nav>
      <details id="ops-history">
        <summary>
          {t(
            '最近 50 次已完成的运营和认证操作',
            'Last 50 completed operations and reviews',
          )}
        </summary>
        {!data.history.length && <p>{t('暂无记录', 'No history')}</p>}
        {data.history.map((x, i) => (
          <p key={i} data-history={x.operation}>
            {new Date(x.occurred).toLocaleString()} ·{' '}
            {label(x.authority === 'REVIEW' ? 'REVIEWER' : x.authority)} ·{' '}
            {label(x.operation)} · {label(x.category)} · {x.ref} ·{' '}
            {t('已完成', 'Completed')}
          </p>
        ))}
      </details>
      <div className="platform-stats">
        {Object.entries(data.metrics).map(([key, value]) => (
          <article key={key} data-metric={key}>
            <small>{label(key)}</small>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <section>
        <h2 id="ops-cases">{t('人工受理', 'Case queue')}</h2>
        {!data.tickets.length && <p>{t('暂无工单', 'No reports')}</p>}
        {data.tickets.map((x) => (
          <Case key={x.id + ':' + x.revision} item={x} run={run} />
        ))}
      </section>
      <section>
        <h2>{t('用户管理', 'Accounts')}</h2>
        <span id="ops-accounts" />
        {data.people.map((x) => (
          <div className="platform-row" key={x.tag} data-user={x.tag}>
            {x.tag} · {x.frozen ? t('已冻结', 'Frozen') : t('可用', 'Active')}
            {!x.protected && (!x.frozen || x.managed) && (
              <Confirm
                run={run}
                id={x.frozen ? 'restore' : 'freeze'}
                cmd={{ op: x.frozen ? 'restore' : 'freeze', tag: x.tag }}
              >
                {x.frozen ? t('解除冻结', 'Restore') : t('冻结', 'Freeze')}
              </Confirm>
            )}
          </div>
        ))}
      </section>
      <section>
        <h2 id="ops-org">{t('企业管理', 'Organizations')}</h2>
        <p>
          {t(
            '仅独立审核人员可在企业工作台审批。',
            'Only the independent reviewer can approve a company.',
          )}
        </p>
        {data.companies.map((x) => (
          <div className="platform-row" key={x.id}>
            {t(x.zh, x.en)} · {label(x.status)}
            {x.status !== 'DISABLED' && (
              <Confirm
                id="disableOrg"
                run={run}
                cmd={{ op: 'disableOrg', id: x.id, revision: x.revision }}
              >
                {t('停用', 'Disable')}
              </Confirm>
            )}
          </div>
        ))}
      </section>
      <section>
        <h2>{t('开发示例参数', 'Sandbox configuration')}</h2>
        <p>
          {t(
            '变更适用于整个合成环境，既有订单保留原价格。',
            'Changes apply to the entire test fixture. Existing orders retain their prices.',
          )}
        </p>
        {data.plans.map((p) => (
          <Config key={p.code + ':' + p.revision} item={p} run={run} />
        ))}
      </section>
    </>
  );
}
