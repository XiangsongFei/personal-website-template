'use client';
import { useText } from '../../talent/shared';
import { capacity, type Organization, type Usage } from './model';

type Team = Pick<Organization, 'org' | 'role' | 'revision' | 'state'>;
type CapacityState = ReturnType<typeof capacity>;

// Display-only proposal. V75 does not supply this object. A future response
// cannot be used to enable an action or to construct an owner ledger.
export type MemberSummary = {
  org: string;
  revision: number;
  role: 'admin' | 'hr';
  status: 'available' | 'full' | 'exhausted' | 'expired' | 'unavailable';
  validUntil: string;
};

export function memberMessage(
  team: Team,
  summary: MemberSummary | undefined,
  now: number,
) {
  if (
    !summary ||
    !Number.isFinite(now) ||
    team.state !== 'approved' ||
    !['hr', 'admin'].includes(team.role) ||
    summary.org !== team.org ||
    summary.role !== team.role ||
    summary.revision !== team.revision ||
    typeof summary.validUntil !== 'string' ||
    !(Date.parse(summary.validUntil) > now)
  )
    return 'unknown';
  switch (summary.status) {
    case 'available':
    case 'full':
    case 'exhausted':
    case 'expired':
    case 'unavailable':
      return summary.status;
    default:
      return 'unknown';
  }
}

export function MemberNotice({
  state,
}: {
  state: ReturnType<typeof memberMessage>;
}) {
  const t = useText();
  switch (state) {
    case 'available':
      return t(
        '招聘助手可用，操作时将再次核对。',
        'The assistant is available. Each action will be checked again.',
      );
    case 'full':
      return t(
        '活动名额已满，请先暂停不再使用的任务。',
        'All slots are occupied. Pause an unused task first.',
      );
    case 'exhausted':
      return t(
        '本月额度已用完，请联系所有者。',
        'Monthly units used up. Contact the owner.',
      );
    case 'expired':
      return t(
        '使用期限已结束，请联系所有者。',
        'Access has expired. Contact the owner.',
      );
    case 'unavailable':
      return t(
        '招聘助手暂不可用，可继续查找人才。',
        'The assistant is unavailable. You can still browse talent.',
      );
    default:
      return t(
        '仅所有者可查看额度。额度尚未核实，请联系所有者处理任务和联系确认。',
        'Only the owner sees usage. Capacity is unverified. Ask the owner to manage tasks and confirm contact.',
      );
  }
}

export function CapacityPanel({
  team,
  state,
  usage,
  waiting,
  recheck,
}: {
  team: Organization;
  state: CapacityState;
  usage?: Usage;
  waiting: boolean;
  recheck?: () => void;
}) {
  const t = useText();
  const measured =
    usage &&
    team.role === 'owner' &&
    ['ready', 'empty', 'full'].includes(state);
  return (
    <div
      role="status"
      className="enterprise-cap"
      data-capacity={waiting ? 'checking' : state}
    >
      {waiting ? (
        <span>{t('正在核对企业额度…', 'Checking team capacity…')}</span>
      ) : state === 'readonly' ? (
        <span>
          {t(
            '只读身份可查看岗位与授权资料，不能发起联系。',
            'View jobs and approved profiles. Contact is disabled for viewers.',
          )}
        </span>
      ) : team.role !== 'owner' ? (
        <span>
          <MemberNotice state="unknown" />
        </span>
      ) : measured && usage ? (
        <>
          <div className="capacity-facts">
            <strong>
              {t('本月剩余', 'Remaining this month')}{' '}
              {Math.max(0, usage.limit! - usage.used)} / {usage.limit}
            </strong>
            <span>
              {t('活动任务', 'Active tasks')} {usage.active} / {usage.slots}
            </span>
            <span>
              {t('额度截止', 'Allocation ends')}{' '}
              {new Date(usage.expires!).toLocaleDateString()}
            </span>
          </div>
          {state === 'empty' && (
            <span>
              {t(
                '本月额度已用完，不能新建任务或申请新确认。',
                'Monthly units used up. No new tasks or approvals.',
              )}
            </span>
          )}
          {usage.active >= usage.slots! && (
            <span>
              {usage.slots === 0
                ? t(
                    '当前没有可用的活动名额。',
                    'No active task slots are available.',
                  )
                : t(
                    '活动名额已满，请先暂停其他任务。',
                    'All slots are in use. Pause another task before activating.',
                  )}
            </span>
          )}
          {usage.used > usage.limit! || usage.active > usage.slots! ? (
            <span>
              {t(
                '已超过当前上限，请核对额度，已有记录保留。',
                'Over the current limit. Check capacity. Existing records are retained.',
              )}
            </span>
          ) : null}
          {usage.limit! - usage.used === 1 && (
            <span>
              {t(
                '仅余 1 次。新建任务和申请新确认各用 1 次。',
                'One unit left. A new task and a new approval each cost one unit.',
              )}
            </span>
          )}
        </>
      ) : (
        <span>
          {state === 'none'
            ? t(
                '尚无核准额度。可编辑岗位、查找人才。',
                'No allocation yet. You can manage jobs and find people.',
              )
            : state === 'expired'
              ? t(
                  '企业额度已到期，仍可查看和停止已有任务。',
                  'The allocation expired. Review or stop existing tasks.',
                )
              : t(
                  '暂时无法核对企业额度，任务操作受限。',
                  'Unable to verify capacity. Task actions are limited.',
                )}
        </span>
      )}
      {recheck && <button onClick={recheck}>{t('重新核对', 'Recheck')}</button>}
    </div>
  );
}
