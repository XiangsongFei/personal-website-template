import EnterprisePage from './enterprise/page';
import {VerifiedWorkspace} from '../_components/verified-workspace';
import {readCurrentSiteStatus} from '../../lib/site/server';
import {requestContext} from '../../lib/context';
import {Dashboard} from '../_components/dashboard';
import {DashboardUnavailable} from '../_components/dashboard-unavailable';

export default async function DashboardPage() {
  const ctx = requestContext.getStore();
  if(ctx?.enterpriseWorkspace)return <EnterprisePage/>;
  if(!ctx?.user)return <VerifiedWorkspace><DashboardUnavailable failure={ctx?.failure}/></VerifiedWorkspace>;
  const site=ctx.readSite ? await ctx.readSite() : await readCurrentSiteStatus(ctx.user.id);
  return <VerifiedWorkspace><Dashboard personalStages={ctx.personalStages} managementDuty={ctx.managementDuty} recruitment={!!ctx.recruitment?.length} platform={ctx.platform} agent={ctx.agent} matching={ctx.matching} inboxScope={ctx.notifications?ctx.workspaceDraftScope:undefined} enterprise={ctx.enterprise} productText={ctx.productText} savedPreview={!!ctx.introduction&&!!ctx.resumeText} fileNavigation={ctx.privateAssets||ctx.fileExperience} site={site}/></VerifiedWorkspace>;
}
