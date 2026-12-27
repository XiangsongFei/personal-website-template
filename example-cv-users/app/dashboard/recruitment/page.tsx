import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { DashboardShell } from '../../_components/dashboard';
import { Careers } from './careers';
import '../talent/talent.css';
import '../matching/matching.css';
import './careers.css';
export default function CareersPage() {
  const ctx = requestContext.getStore();
  if (!ctx?.user || !ctx.recruitment?.length || !ctx.workspaceDraftScope)
    return null;
  return (
    <VerifiedWorkspace>
      <DashboardShell section="recruitment">
        <Careers
          key={ctx.workspaceDraftScope}
          scope={ctx.workspaceDraftScope}
          enabled={ctx.recruitment}
        />
      </DashboardShell>
    </VerifiedWorkspace>
  );
}
