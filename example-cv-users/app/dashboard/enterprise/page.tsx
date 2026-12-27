import { Careers } from '../recruitment/careers';
import '../matching/matching.css';
import '../recruitment/careers.css';
import { InboxLink } from '../notifications/link';
import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Enterprise } from './workspace';
import '../talent/talent.css';
import './workspace.css';
export default function EnterprisePage() {
  const ctx = requestContext.getStore();
  if (ctx?.enterpriseWorkspace) {
    if (!ctx.user || !ctx.workspaceDraftScope || !ctx.recruitment?.includes(9) || ctx.failure)
      return null;
    return (
      <VerifiedWorkspace>
        <main className="dashboard company-shell" id="dashboard-main">
          <Careers enterprise key={ctx.workspaceDraftScope}
            scope={ctx.workspaceDraftScope} enabled={ctx.recruitment} />
        </main>
      </VerifiedWorkspace>
    );
  }
  // Only the original isolated talent fixture can select the legacy workspace.
  if (!ctx?.user || !ctx.enterprise || !ctx.workspaceDraftScope) return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="enterprise">
        {ctx.notifications && <InboxLink scope={ctx.workspaceDraftScope} />}
        <Enterprise
          matching={ctx.matching}
          notifications={ctx.notifications}
          key={ctx.workspaceDraftScope}
          scope={ctx.workspaceDraftScope}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
