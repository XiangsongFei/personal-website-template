'use client';
import {WorkspaceLink} from './workspace-link';
import {AccountHome} from './account-home';
import {ChangePasswordForm} from './change-password-form';
import {DashboardIcon, DashboardShell} from './dashboard';
import {useUiLocale} from './ui-locale';

export function AccountWorkspace({section, email, enterprise, fileNavigation}: {
  section: 'account' | 'password'; email: string; enterprise?: boolean; fileNavigation?: boolean;
}) {
  const {t, locale} = useUiLocale();
  const password = section === 'password';
  const suffix=enterprise?'?workspace=enterprise&lang='+locale:'';
  const panel=(
    <div className={`account-workspace account-workspace-${section}`}>
      <div className="account-layout">
        <section className="account-overview" aria-labelledby="account-title">
          <h1 id="account-title" className="account-page-heading">{enterprise?(locale==='zh'?'企业账号与安全':'Enterprise account security'):t('账户与安全')}</h1>
          <AccountHome email={email} passwordOpen={password} enterprise={enterprise}/>
        </section>
        {password && <section className="account-password-panel" aria-labelledby="account-password-title">
          <div className="account-password-heading">
            <h2 id="account-password-title" className="account-panel-title">{t('修改密码')}</h2>
            <WorkspaceLink className="dashboard-action dashboard-action-icon" href={'/account'+suffix}
              aria-label={locale === 'zh' ? '关闭修改密码' : 'Close password panel'}><DashboardIcon kind="close"/></WorkspaceLink>
          </div>
          <ChangePasswordForm enterprise={enterprise}/>
        </section>}
      </div>
    </div>
  );
  if(enterprise)return <main className="dashboard enterprise-settings">
    <div className="dashboard-main">
      <a className="dashboard-action dashboard-action-text" href={'/dashboard/enterprise?lang='+locale}>
        ← {locale==='zh'?'返回企业工作台':'Return to enterprise workspace'}
      </a>
      {panel}
    </div>
  </main>;
  return <DashboardShell section={section} fileNavigation={fileNavigation}>{panel}</DashboardShell>;
}
