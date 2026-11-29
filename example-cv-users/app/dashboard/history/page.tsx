import {DashboardShell} from '../../_components/dashboard';
import {HistoryWorkspace} from '../../_components/history-workspace';
import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {requestContext} from '../../../lib/context';

export default function HistoryPage(){
  const context=requestContext.getStore();
  if(!context?.user||!context.workspaceDraftScope)return <VerifiedWorkspace>
    <section className="dashboard-unavailable"><h1>Example CV</h1></section>
  </VerifiedWorkspace>;
  return <VerifiedWorkspace><DashboardShell section="history" fileNavigation={context.privateAssets||context.fileExperience}>
    <HistoryWorkspace key={context.workspaceDraftScope} scope={context.workspaceDraftScope} publishing={context.historyPublication}
      source={context.historyRead?'account':context.historyExample?'example':'unopened'}/>
  </DashboardShell></VerifiedWorkspace>;
}
