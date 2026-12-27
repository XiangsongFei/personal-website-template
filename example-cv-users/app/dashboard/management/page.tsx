import { requestContext } from '../../../lib/context';
import { VerifiedWorkspace } from '../../_components/verified-workspace';
import { StaffConsole } from '../recruitment/staff-console';
import '../talent/talent.css';
import '../matching/matching.css';
import '../recruitment/careers.css';

export default function ManagementPage() {
  const ctx = requestContext.getStore();
  const duty = ctx?.managementDuty;
  if (
    !ctx?.user || !ctx.workspaceDraftScope || ctx.failure || !duty ||
    !ctx.recruitment?.includes(duty === 'review' ? 9 : 13)
  ) return null;

  return (
    <VerifiedWorkspace>
      <StaffConsole
        key={ctx.workspaceDraftScope + '/' + duty}
        scope={ctx.workspaceDraftScope}
        duty={duty}
        enabled={ctx.recruitment}
      />
    </VerifiedWorkspace>
  );
}
