import { requestContext } from '../../../../lib/context';
import { VerifiedWorkspace } from '../../../_components/verified-workspace';
import { DashboardShell } from '../../../_components/dashboard';
import { Search } from './search';
import '../talent.css';
export default function SearchPage() {
  const context = requestContext.getStore();
  if (!context?.talent || !context.user || !context.workspaceDraftScope)
    return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="privacy">
        <Search
          key={context.workspaceDraftScope}
          scope={context.workspaceDraftScope}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
