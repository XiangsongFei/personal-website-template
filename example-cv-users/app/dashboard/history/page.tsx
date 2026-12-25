import {CommittedPublicationHistory} from '../../_components/committed-publication-history';
import {PublicationHistoryLinks} from '../../_components/publication-details';
import {OwnerFileHistory} from '../../_components/owner-file-history';
import {DashboardShell} from '../../_components/dashboard';
import {HistoryWorkspace} from '../../_components/history-workspace';
import {V41PrivateHistory} from '../../_components/v41-private-history';
import {VerifiedWorkspace} from '../../_components/verified-workspace';
import {publicationHistoryTab} from '../../../lib/history/publication-location';
import {requestContext} from '../../../lib/context';

export default async function HistoryPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const context=requestContext.getStore();
  if(!context?.user||!context.workspaceDraftScope)return <VerifiedWorkspace>
    <section className="dashboard-unavailable"><h1>Example CV</h1></section>
  </VerifiedWorkspace>;
  const tab=publicationHistoryTab(await searchParams);
  const site=!tab&&context.privateTextHistory&&context.readSite
    ? await context.readSite() : undefined;
  return <VerifiedWorkspace><DashboardShell section="history" fileNavigation={context.privateAssets||context.fileExperience}>
    {tab&&context.committedPublicationHistory?<CommittedPublicationHistory key={context.workspaceDraftScope+':'+tab} scope={context.workspaceDraftScope} tab={tab}/>:
    <HistoryWorkspace publicationLinks={!tab&&context.committedPublicationHistory?<PublicationHistoryLinks/>:undefined} key={context.workspaceDraftScope+':'+(tab??'all')} scope={context.workspaceDraftScope}
      publishing={context.historyPublication} publicationTab={tab} siteVersions={context.draftMetadata}
      privateFileVersions={!tab&&context.ownerFileHistory?<OwnerFileHistory scope={context.workspaceDraftScope}/>:undefined}
      source={tab&&context.textRehearsal==='owner'&&(!context.historyRead||!context.historyPublication)?'unopened':
        context.historyRead?'account':context.historyExample&&(tab||!context.privateTextHistory)?'example':'unopened'}
      privateVersions={!tab&&context.privateTextHistory?<V41PrivateHistory
        siteId={site?.state==='private'?site.siteId:undefined} scope={context.workspaceDraftScope}/>:undefined}/>}
  </DashboardShell></VerifiedWorkspace>;
}
