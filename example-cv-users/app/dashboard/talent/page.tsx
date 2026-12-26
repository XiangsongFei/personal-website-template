import { CompareLink } from '../matching/link';
import { InboxLink } from '../notifications/link';
import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Talent } from './talent';
import './talent.css';
export default function TalentPage() {
  const context = requestContext.getStore();
  if (!context?.talent || !context.user || !context.workspaceDraftScope)
    return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="privacy">
        {context.matching && <CompareLink />}
        {context.notifications && (
          <InboxLink scope={context.workspaceDraftScope} />
        )}
        <Talent
          key={context.workspaceDraftScope}
          enterprise={context.enterprise}
          scope={context.workspaceDraftScope}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
