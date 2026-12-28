'use client';
import { useText } from '../../talent/shared';

export function ApplicationGuide() {
  const t = useText();
  return (
    <div className="enterprise-guide" data-application-guide>
      <details>
        <summary>{t('提交前核对清单', 'Before submitting')}</summary>
        <h3>{t('首次申请企业身份', 'Set up an organization')}</h3>
        <ol>
          <li>
            {t(
              '输入企业名称，创建私人草稿。',
              'Enter the organization name and create a private draft.',
            )}
          </li>
          <li>
            {t(
              '核对资料、保存修改，再点击“提交认证”。',
              'Review the details, save any edits and select Submit for review.',
            )}
          </li>
          <li>
            {t(
              '在此查看审核状态。通过后才能使用已开放的招聘功能。',
              'Check the status here. Available recruiting tools require approval.',
            )}
          </li>
        </ol>
        <ul>
          <li>
            {t(
              '核对企业名称。可补充中英文名称、城市、行业和规模。',
              'Check the name. You can add Chinese and English names, city, industry and size.',
            )}
          </li>
          <li>
            {t(
              '可填写企业简介、官网首页和本人招聘职责。请勿填写私人联系方式。',
              'Optionally add a description, website and your hiring responsibilities. Omit personal contact details.',
            )}
          </li>
        </ul>
        <p>
          {t(
            '已有企业？向负责人索取企业编号，选择“加入企业”申请成为成员。',
            'Joining an existing organization? Ask its owner for the organization ID and choose Join organization.',
          )}
        </p>
      </details>
    </div>
  );
}

export function AssistantRequirements() {
  const t = useText();
  return (
    <details className="career-group" data-assistant-requirements>
      <summary>
        {t('使用招聘助手前', 'Before using the recruiting assistant')}
      </summary>
      <p data-task-hold>
        {t(
          '新建招聘任务和申请联系确认暂未开放。',
          'Creating recruiting tasks and requesting approval to contact candidates are temporarily unavailable.',
        )}
      </p>
      <p>
        {t(
          '企业须通过认证。所有者、管理员或招聘人员可在已开放的岗位中使用，成员只读身份不能执行任务。',
          'The organization must be verified. Owners, administrators and recruiters can use available jobs. Viewers cannot run tasks.',
        )}
      </p>
      <p>
        {t(
          '另需有效企业额度和可用任务名额。请向企业所有者核对。认证通过不会自动获得额度。',
          'A separate team allocation and available task slots are required. Check with the owner. Verification does not grant capacity.',
        )}
      </p>
      <p>
        {t(
          '职位说明由本地规则起草。每次站内联系仍需人才许可和人工确认。',
          'Local rules draft the job description. Each in-app request requires candidate consent and human confirmation.',
        )}
      </p>
    </details>
  );
}
