import {edgeOnly} from '../lib/company/display-stop.mjs';
import {configuredTrial,roleOf} from '../lib/recruitment-review/trial.mjs';
import {enterprisePreview} from '../lib/account/enterprise-preview';
import {titleLanguage} from '../lib/page-metadata';
import {creationQuery,continueAt} from '../lib/account/creation';
import {workspaceDenial} from '../lib/recruitment/workspace-denial';
import {artService,enabledStages,readWorkspaceAccess,recruitApi} from '../lib/recruitment/server';
import {enabled as talentEnabled,talentAPI,enterpriseEnabled,inboxEnabled,matchEnabled,agentEnabled,platformEnabled} from '../lib/talent/server';
import {productionBuild} from '../lib/production-build.ts';
import {previewRoute} from '../lib/workspace-origin';
import {ownerFileHistoryPath} from '../lib/assets/owner-file-history';
import {accountFiles,ordinaryPair,syntheticPair,privateDashboard,privateOwner,privateOwnerBindings} from '../lib/site/private-owner';
import {managedPublishing} from '../lib/site/managed-publishing';
import {productText} from '../lib/site/product-text';
import {requireVpcOwner} from './v5-access';
import {approval as v5Approval} from '../lib/v5-approval';
import {v5Worker} from '../lib/v5-target';
import handler from 'vinext/server/app-router-entry';
import { accountAPI } from '../lib/account/api';
import {ownerQualificationActivityEnabled} from '../lib/business/owner-qualification-handoff';
import {ownerQualificationActivityPath} from '../lib/business/owner-qualification-contract.mjs';
import {draftRecoveryKeyAPI, draftRecoveryEnabled} from '../lib/site/draft-recovery-server';
import {draftRecoveryPath} from '../lib/editor/draft-recovery';
import {ownerQualificationActivityAPI} from '../lib/site/owner-qualification-activity-server';
import {preference,rememberWorkspace,companyLandingAllowed} from '../lib/account/landing';
import { digest, configuration, restrictedPilot, usesOwnerText, type UsersEnv } from '../lib/config';
import { createSession } from '../lib/auth/session';
import {introductionAPI, introductionEnabled, introductionPath, readIntroductionSite, workspaceScope} from '../lib/site/introduction-server';
import {ownerSetupPath} from '../lib/site/owner-setup-contract';
import {ownerSetupAPI,ownerSetupEnabled,ownerWorkspaceSetupEnabled,readOwnerSite} from '../lib/site/owner-setup-server';
import {resumeTextAPI, resumeTextEnabled, resumeTextPath} from '../lib/site/resume-text-server';
import {textRehearsalEnabled,j6OwnerEnabled,j6OwnerPath,j6OwnerRelease} from '../lib/publication/j6-owner-release';
import {siteVersionsPath} from '../lib/editor/site-version-persistence';
import {draftMetadataAPI,draftMetadataEnabled} from '../lib/site/draft-metadata-server';
import {appearancePath} from '../lib/editor/appearance-persistence';
import {methodPairsPath} from '../lib/editor/method-pair-persistence';
import {assetsEnabled,imageConsentAPI,ownerCatalogAPI,ownerCatalogEnabled,ownerReferenceAPI,ownerReferenceEnabled,ownerReferenceRoute,
    ownerFileHistoryAPI,ownerFileHistoryEnabled,nativeFileRoute,privateAssetAdapter,privateAssetsAPI} from '../lib/assets/server';
import {filesPath} from '../lib/assets/contract';
import {historyEnabled,historyAPI,historyPublicationEnabled} from '../lib/history/server';
import {historyPath} from '../lib/history/model';
import {privateTextHistoryPath} from '../lib/history/v41-contract';
import {privateTextHistoryAPI,privateTextHistoryEnabled} from '../lib/history/v41-server';
import {publicationEnabled,ownerPublicationAPI} from '../lib/publication/server';
import {publicationPath} from '../lib/publication/model';
import {publicPublication} from '../lib/publication/public-server';
import { requestContext } from '../lib/context';
import {ownerSharePath,recipientPdfPath,recipientSharePath} from '../lib/pdf-share/contract';
import {ownerShareAPI,recipientPageHeaders,recipientPdfAPI,shareOwnerEnabled,shareRecipientOrigin,shareUnavailable} from '../lib/pdf-share/server';
import {aiAPI,aiMode} from '../lib/ai/server';
import {companyVisitor} from '../lib/company/visitor.mjs';
export {PersonalGuideMeter} from './personal-guide.mjs';
export {CompanySite,CompanyAddress} from './company-site.mjs';
export { PortfolioGrants, PortfolioRead } from './portfolio-native.mjs';
export { EnterpriseMaterialTrial } from './enterprise-materials.mjs';
export { RecoveryState } from './recovery-state';

const reservedFilePaths = ['/api/assets', '/api/files', '/public/assets', '/private/s35', '/storage/v1'];
const assetAliases = ['/_next/image', '/_vinext/image'];
const staticModulePath = /^\/_next\/static\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/;

function closedFileRoute(status = 404) {
    return new Response(null, { status, headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
    } });
}

export default {
    async fetch(request: Request, env: UsersEnv, ctx: ExecutionContext) {
        if(productionBuild&&env.USERS_MODE!=='production')return closedFileRoute(503);
        const url = new URL(request.url);
        if (v5Approval || env.USERS_MODE === 'hosted-staging-v5') {
            try {
                const hosted = v5Worker(env);
                if (!hosted || url.origin !== hosted.target.appOrigin) throw Error('V5_ORIGIN');
                if (hosted.target.vpc) await requireVpcOwner(hosted.target.vpc,request);
            } catch {
                return new Response(null, {status:503,headers:{'Cache-Control':'no-store'}});
            }
        }
        if((env.USERS_MODE==='s5-private'||env.USERS_MODE==='isolated'&&env.USERS_S5_MANAGED_MODE!==undefined)
            &&!managedPublishing(env))return closedFileRoute(503);
        // Direct share handlers run before authentication or page admission.
        // A conflicting binding cannot enable them under either private profile.
        // Only the independent display worker may serve the official v9 path.
        if(edgeOnly(url))return closedFileRoute();
        if(url.pathname.startsWith('/company/'))return companyVisitor(request,url,env);
        const workspaceRoute=previewRoute(env,request);
        if(workspaceRoute)return workspaceRoute;
        const hasRecruitment=env.USERS_MODE==='production'&&Object.hasOwn(env,'USERS_RECRUITMENT_STAGES');
        const websiteSelected=env.USERS_MODE==='production'&&(
            env.USERS_S5_SITE_MODE!==undefined||env.USERS_S5_PUBLISH_MODE!==undefined||env.USERS_S5_OWNER_PIN!==undefined);
        const attachmentsClosed=hasRecruitment||(websiteSelected&&!privateOwner(env));
        // Both profiles require the complete authenticated file and recruitment configuration.
        const pair=hasRecruitment&&(ordinaryPair(env)||syntheticPair(env))&&enabledStages(env).length>0&&!!privateOwner(env);
        const ordinaryFiles=(!hasRecruitment||pair)&&websiteSelected&&privateOwnerBindings(env)?.ordinaryFiles===true;
        const catalogClosed=(attachmentsClosed&&!pair)||(websiteSelected&&!ordinaryFiles);
        const recipientOrigin=shareRecipientOrigin(env);
        if(attachmentsClosed&&recipientOrigin&&url.origin===recipientOrigin)return shareUnavailable();
        if(recipientOrigin&&url.origin===recipientOrigin){
            if(url.pathname===recipientPdfPath)return recipientPdfAPI(request,env);
            if(url.pathname===recipientSharePath){
                if(url.search||!['GET','HEAD'].includes(request.method))return shareUnavailable();
                const pageHeaders=new Headers(request.headers);
                pageHeaders.delete('cookie');
                pageHeaders.delete('authorization');
                const page=new Request(request,{headers:pageHeaders});
                const rendered=await requestContext.run({pdfShareRecipient:true},()=>handler.fetch(page,env,ctx));
                const response=new Response(rendered.body,{status:rendered.status,headers:rendered.headers});
                recipientPageHeaders(response.headers);
                return response;
            }
            if(url.origin!==env.USERS_APP_ORIGIN){
                if(staticModulePath.test(url.pathname)&&['GET','HEAD'].includes(request.method))
                    return env.ASSETS.fetch(new Request(url.toString(),{method:request.method}));
                return shareUnavailable();
            }
        }
        if (url.origin !== env.USERS_APP_ORIGIN) {
            return await publicPublication(request,url,env)??closedFileRoute(421);
        }
        // Reserve noncanonical aliases and all production file access before static assets.
        let pagePath: string;
        try { pagePath = decodeURIComponent(url.pathname).replace(/[\\/]+/g, '/'); }
        catch { return closedFileRoute(); }
        // A later decode or dot-segment normalization must not hand a
        // different route to the static binding or the app router.
        const namespace = pagePath.toLowerCase().replace(/;[^/]*/g, '').replace(/\/{2,}/g, '/');
        // eslint-disable-next-line no-control-regex -- Decoded route paths explicitly reject ASCII control characters.
        if (/%[\da-f]{2}/i.test(pagePath) || /[\u0000-\u001f\u007f]/.test(pagePath) ||
            /(?:^|\/)\.{1,2}(?:\/|$)/.test(namespace))
            return closedFileRoute();
        if(attachmentsClosed&&(namespace===ownerSharePath||namespace.startsWith(ownerSharePath+'/')||
            namespace.replace(/\/+$/,'')==='/dashboard/shares'))return shareUnavailable();
        if(catalogClosed&&(namespace===filesPath||namespace.startsWith(filesPath+'/')||
            namespace.replace(/\/+$/,'')==='/dashboard/files'))return closedFileRoute();
        if(namespace.startsWith('/api/contact-exchange'))return namespace===pagePath&&pagePath===url.pathname&&namespace==='/api/contact-exchange'?recruitApi(request,env):closedFileRoute();
        if(namespace.startsWith('/api/recruitment'))return namespace===pagePath&&pagePath===url.pathname&&namespace==='/api/recruitment'?recruitApi(request,env):closedFileRoute();
        const management = url.pathname === '/dashboard/management';
        if (namespace.startsWith('/dashboard/management') && !management) return closedFileRoute();
        if(namespace.startsWith('/dashboard/recruitment')&&(!enabledStages(env).length||url.pathname!=='/dashboard/recruitment'))return closedFileRoute();
        if(talentEnabled(env)&&request.method==='GET'&&!url.search&&/^\/s8-site\/[a-z][a-z0-9-]{1,46}[a-z0-9]$/.test(url.pathname)){
            const visitor=new URL('https://'+url.pathname.slice(9)+'.sites.example.test/');
            return await publicPublication(new Request(visitor,{headers:{Accept:'text/html'}}),visitor,env)??closedFileRoute();
        }
        if(namespace.startsWith('/dashboard/agent')&&(!agentEnabled(env)||url.pathname!=='/dashboard/agent'))return closedFileRoute();
        if(namespace.startsWith('/dashboard/platform')&&(!platformEnabled(env)||url.pathname!=='/dashboard/platform'))return closedFileRoute();
        if(namespace.startsWith('/dashboard/matching')&&(!matchEnabled(env)||url.pathname!=='/dashboard/matching'))return closedFileRoute();
        if(namespace.startsWith('/dashboard/notifications')&&(!inboxEnabled(env)||url.pathname!=='/dashboard/notifications'))return closedFileRoute();
        let managedEnterprise = url.pathname === '/dashboard/enterprise' && enabledStages(env).includes(9);
        if (namespace.startsWith('/dashboard/enterprise') && !managedEnterprise &&
            (!enterpriseEnabled(env) || url.pathname !== namespace)) return closedFileRoute();
        if(namespace==='/api/talent')return talentAPI(request,env);
        if(namespace.startsWith('/dashboard/talent')&&(!talentEnabled(env)||url.pathname!==namespace))
            return closedFileRoute();
        const ownerCatalog=!catalogClosed&&ownerCatalogEnabled(env);
        let privateAssets=!catalogClosed&&(assetsEnabled(env)||ownerCatalog);
        const pdfShareOwner=!attachmentsClosed&&shareOwnerEnabled(env);
        if(namespace.replace(/\/+$/,'')===ownerSharePath||namespace.startsWith(ownerSharePath+'/'))
            return namespace===url.pathname?ownerShareAPI(request,env):shareUnavailable();
        if(namespace===recipientSharePath||namespace.startsWith(recipientSharePath+'/'))return shareUnavailable();
        const fileExperience=env.USERS_MODE==='production'&&!websiteSelected&&!attachmentsClosed;
        if(namespace.startsWith('/api/image-consent'))
            return ownerCatalog&&pair&&ordinaryPair(env)&&namespace==='/api/image-consent'&&url.pathname===namespace
                ? imageConsentAPI(request,env):closedFileRoute();
        if(ownerCatalog&&url.pathname===filesPath&&request.method==='GET')return ownerCatalogAPI(request,env);
        if(ownerReferenceEnabled(env)&&pagePath===url.pathname&&namespace===pagePath&&ownerReferenceRoute(url.pathname,request.method))
            return ownerReferenceAPI(request,env);
        if(namespace===ownerFileHistoryPath||namespace.startsWith(ownerFileHistoryPath+'/'))
            return pagePath===url.pathname&&namespace===pagePath?ownerFileHistoryAPI(request,env):closedFileRoute();
        if(pagePath===url.pathname&&namespace===pagePath&&
            (privateAssetAdapter(env,pagePath,request.method)||nativeFileRoute(env,pagePath,request.method)))
            return privateAssetsAPI(request,env);
        if (namespace.replace(/\/+$/, '') === '/dashboard/files' &&
            (!(privateAssets || fileExperience || pdfShareOwner) || url.pathname !== '/dashboard/files'))
            return closedFileRoute();
        // A pre-recruitment S5 bookmark may reach sign-in only. Never
        // render a shares page or enable a file adapter for that profile.
        const legacyShareBookmark = url.pathname === '/dashboard/shares' && !url.search &&
            (request.method === 'GET' || request.method === 'HEAD') &&
            !hasRecruitment && websiteSelected && !attachmentsClosed &&
            privateOwnerBindings(env)?.general === true && !ordinaryFiles && !pdfShareOwner;
        if (namespace.replace(/\/+$/, '') === '/dashboard/shares' && !legacyShareBookmark &&
            (!(fileExperience || pdfShareOwner) || url.pathname !== '/dashboard/shares'))
            return closedFileRoute();
        if ([...reservedFilePaths, ...assetAliases].some(prefix => namespace === prefix || namespace.startsWith(prefix + '/')))
            return closedFileRoute();
        // Serve only canonical build assets via the static binding. The image
        // optimizer aliases above can resolve paths without this route guard.
        if (namespace === '/_next/static' || namespace.startsWith('/_next/static/')) {
            if (!staticModulePath.test(url.pathname) || pagePath !== url.pathname)
                return closedFileRoute();
            if (request.method === 'GET' || request.method === 'HEAD')
                return env.ASSETS.fetch(request);
        }
        if (url.pathname === '/')
            return new Response(null, { status: 307, headers: { Location: '/login', 'Cache-Control': 'private, no-store' } });
        if (url.pathname === '/user' || url.pathname.startsWith('/user/'))
            return new Response('Not found', { status: 404 });
        if (url.pathname === '/api/admin/v1' || url.pathname.startsWith('/api/admin/v1/'))
            return Response.json({ ok: false, message: '接口不可用。' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
        if(namespace===draftRecoveryPath||namespace.startsWith(draftRecoveryPath+'/'))
            return pagePath===url.pathname&&namespace===pagePath ? draftRecoveryKeyAPI(request,env) : closedFileRoute();
        if (namespace===ownerQualificationActivityPath||namespace.startsWith(ownerQualificationActivityPath+'/'))
            return url.pathname===ownerQualificationActivityPath&&pagePath===url.pathname
                ?ownerQualificationActivityAPI(request,env):closedFileRoute();
        if (url.pathname.startsWith('/api/account/'))
            return accountAPI(request, env);
        if(namespace===ownerSetupPath||namespace.startsWith(ownerSetupPath+'/'))
            return pagePath===url.pathname&&namespace===pagePath?ownerSetupAPI(request,env):closedFileRoute();
        // Isolated text services have appearance persistence only. Reviews
        // must never become selectable private history or restore targets.
        if(textRehearsalEnabled(env)&&[methodPairsPath,siteVersionsPath].some(path=>namespace===path||namespace.startsWith(path+'/')))
            return closedFileRoute();
        if ([appearancePath,methodPairsPath,siteVersionsPath].some(path=>namespace===path||namespace.startsWith(path+'/')))
            return pagePath === url.pathname && namespace === pagePath ? draftMetadataAPI(request,env) : closedFileRoute();
        const introduction = introductionEnabled(env);
        if (introduction && (url.pathname === introductionPath || url.pathname === introductionPath + '/operation'))
            return introductionAPI(request, env);
        if(namespace===j6OwnerPath||namespace.startsWith(j6OwnerPath+'/'))
            return pagePath===url.pathname&&namespace===pagePath?j6OwnerRelease(request,env):closedFileRoute();
        const publicationCandidate=publicationEnabled(env);
        if(publicationCandidate&&pagePath===url.pathname&&namespace===pagePath&&
            (pagePath===publicationPath||pagePath===publicationPath+'/receipt'))
            return ownerPublicationAPI(request,env);
        if(namespace===privateTextHistoryPath||namespace.startsWith(privateTextHistoryPath+'/'))
            return namespace===url.pathname&&namespace===pagePath?privateTextHistoryAPI(request,env):closedFileRoute();
        const historyRead=historyEnabled(env);
        if(historyRead&&url.pathname.startsWith(historyPath+'/')&&pagePath===url.pathname&&namespace===pagePath)
            return historyAPI(request,env);
        const resumeText = resumeTextEnabled(env);
        if (resumeText && url.pathname.startsWith(resumeTextPath+'/'))
            return resumeTextAPI(request, env);
        if(namespace==='/api/ai'||namespace.startsWith('/api/ai/')) return aiAPI(request,env);
        if (url.pathname.startsWith('/api/'))
            return Response.json({ ok: false, message: '接口不可用。' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
        if (['/reset-password', '/auth/callback'].includes(url.pathname) && url.search)
            return new Response(null, { status: 303, headers: { Location: url.pathname === '/' ? '/login' : url.pathname, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
        if (!['GET','HEAD'].includes(request.method)) {
            return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD', 'Cache-Control':'private, no-store'}});
        }
        let user, session, failure: 'network' | 'limited' | 'unavailable' | undefined;
        const landing = url.pathname === '/dashboard' || url.pathname === '/dashboard/';
        const dashboard = pagePath === '/dashboard' || pagePath.startsWith('/dashboard/');
        const accountWorkspace = ['/account', '/change-password'].includes(url.pathname);
        const product=productText(env);
        const checking=product&&request.method==='HEAD'&&url.pathname==='/dashboard/editor'&&
            request.headers.get('X-Product-Text-Check')==='1';
        if(checking&&request.headers.get('sec-fetch-site')==='cross-site')
            return new Response(null,{status:403,headers:{'Cache-Control':'private, no-store'}});
        if (dashboard || accountWorkspace) {
            try {
                configuration(env);
                const pilot=restrictedPilot(env);
                session = createSession(env, request.headers.get('cookie') ?? '','account',{allowRefresh:!pilot});
                user = await session.identity();
                if(pilot&&user&&(!user.passwordPurpose||!await usesOwnerText(env,user.id)))return closedFileRoute(403);
            }
            catch {
                if(restrictedPilot(env))return closedFileRoute(503);
                failure = 'unavailable';
            }
            if (!user) failure ??= session?.transient();
            if (!user && !failure && !checking) {
                // Carry only a validated explicit language. The fragment is display-only.
                const scopedOps = management && env.ECV_WORKSPACE_PREVIEW === 'ops';
                const language = (managedEnterprise || scopedOps) && creationQuery(url.search).get('lang');
                // Keep the existing generic API challenge. A document sign-in
                // must resume the enterprise workspace even without a locale.
                const enterprisePage = managedEnterprise && (request.headers.get('sec-fetch-mode')==='navigate' ||
                    request.headers.get('accept')?.split(',').some(value=>value.trim().split(';')[0]==='text/html'));
                const login = accountWorkspace&&url.searchParams.get('workspace')==='enterprise'
                    ? '/login/enterprise'+(creationQuery(url.search).get('lang')?'?lang='+creationQuery(url.search).get('lang'):'')
                    : language ? '/login?lang=' + language + (managedEnterprise ? '#enterprise' : '') :
                    enterprisePage ? '/login#enterprise' : '/login';
                const response = new Response(null, { status: 303, headers: { Location: landing ? continueAt('/login',url.search) : login, 'Cache-Control': 'private, no-store' } });
                return session ? session.apply(response) : response;
            }
        }
        if (legacyShareBookmark) return closedFileRoute();
        // This presentation key scopes in-memory edits. It is never an authorization input.
        const workspaceDraftScope = user ? await workspaceScope(user.id, user.sessionId) : undefined;
        if (request.method === 'HEAD' && url.pathname === '/dashboard/files' && fileExperience && !privateAssets && workspaceDraftScope && session) {
            // The local file picker verifies the current account without rendering the files page.
            return session.apply(new Response(null, {status: 200, headers: {
                'Cache-Control': 'private, no-store',
                'Referrer-Policy': 'no-referrer',
                'X-Content-Type-Options': 'nosniff',
                'X-Workspace-Draft-Scope': workspaceDraftScope,
                Vary: 'Cookie',
            }}));
        }
        const textAudience = !!user && (product ? user.passwordPurpose : await usesOwnerText(env,user.id));
        if(checking){
            const headers=new Headers({'Cache-Control':'private, no-store',Vary:'Cookie, X-Workspace-Draft-Scope'});
            const status=failure?503:!user?401:!textAudience||!workspaceDraftScope||
                request.headers.get('X-Workspace-Draft-Scope')!==workspaceDraftScope?409:200;
            if(status===200&&workspaceDraftScope){
                headers.set('X-Workspace-Draft-Scope',workspaceDraftScope);
                headers.set('X-Product-Text-Check','confirmed');
            }
            const response=new Response(null,{status,headers});
            return session?session.apply(response):response;
        }

        // An expired trial can still select a shell. It must never grant an operation.
        const plan = user?.passwordPurpose ? configuredTrial(env) : undefined;
        const dedicated = !!(plan && user && ['owner','hr'].includes(roleOf(plan,user.id)??''));
        // Preserve the existing HEAD workspace-scope contract for signed clients.
        if(request.method==='GET'&&dedicated&&session&&dashboard&&!landing&&!managedEnterprise&&!management&&
           ['/dashboard/recruitment','/dashboard/editor','/dashboard/website','/dashboard/history','/dashboard/files','/dashboard/ai'].includes(url.pathname)){
            const language=creationQuery(url.search).get('lang');
            return session.apply(new Response(null,{status:303,headers:{Location:'/dashboard/enterprise'+(language?'?lang='+language:''),'Cache-Control':'private, no-store'}}));
        }
        const personal = !dedicated && url.searchParams.getAll('personal').length === 1 &&
            url.searchParams.get('personal') === '1' &&
            url.searchParams.getAll('lang').length <= 1 &&
            (!url.searchParams.has('lang') || creationQuery(url.search).has('lang')) &&
            Array.from(url.searchParams.keys()).every(k => k === 'personal' || k === 'lang');
        const creating=!dedicated&&creationQuery(url.search).has('create');
        const preferenceKey=(landing||managedEnterprise)&&user?.passwordPurpose&&enabledStages(env).includes(9)
            ? await digest('workspace-choice-v1/'+user.id):undefined;
        const previous=dedicated?'enterprise':preferenceKey?preference(request.headers.get('cookie')??'',preferenceKey):undefined;
        const access = (management || managedEnterprise || landing) && user?.passwordPurpose && session && workspaceDraftScope
            ? await readWorkspaceAccess(env, session, user.id, workspaceDraftScope,landing&&!personal&&!creating&&!previous)
            : null;
        const workspace = access && access !== 'unavailable' ? access : undefined;
        const managementDuty = workspace?.duty ?? undefined;
        if ((management && !managementDuty) || ((managedEnterprise || (landing && dedicated)) && !workspace?.enterprise)) {
            const denied = workspaceDenial(request,
                management ? '/dashboard/management' : '/dashboard/enterprise',
                closedFileRoute(failure || access === 'unavailable' ? 503 : 403));
            return session ? session.apply(denied) : denied;
        }
        const companyLanding=landing&&companyLandingAllowed({allowed:workspace?.enterprise===true&&!managementDuty,
            explicitPersonal:personal,creating,member:workspace?.member===true||enterprisePreview(env,user),previous});
        if(companyLanding){
            managedEnterprise=true;
            pagePath='/dashboard/enterprise';
        }
        const filesAllowed=await accountFiles(env,user?.passwordPurpose?user.id:undefined);
        if(!filesAllowed&&pagePath==='/dashboard/files')return closedFileRoute();
        privateAssets=privateAssets&&filesAllowed;
        const siteSession = session;
        const ownerSetup=ownerSetupEnabled(env);
        const ownerFileHistory=filesAllowed&&!websiteSelected&&!attachmentsClosed&&pagePath==='/dashboard/history'&&!!user?.passwordPurpose&&ownerFileHistoryEnabled(env);
        const privateTextHistory=pagePath==='/dashboard/history'&&textAudience&&privateTextHistoryEnabled(env);
        // Standalone consoles do not render personal publishing controls.
        // Keep the verified workspace and signed module check above intact.
        const personalShell = dashboard && !management && !managedEnterprise;
        const ownerReview=!!(personalShell&&session&&user?.passwordPurpose&&workspaceDraftScope&&request.method==='GET'
            &&await privateDashboard(env,session,user.id,workspaceDraftScope));
        // S5's previous text-only restriction still applies to shares and to unbound files.
        if(ownerReview&&(pagePath==='/dashboard/shares'||pagePath==='/dashboard/files'&&!privateAssets))return closedFileRoute();
        const textRehearsal=ownerReview?'owner':textRehearsalEnabled(env)
            ?env.USERS_S5_MANAGED_MODE==='signed-v1'?'managed':env.USERS_J6_OWNER_MODE==='text-postgres'?'postgres':'memory':false;
        // The text-only binding implements appearance, not restorable J5
        // versions or project method pair persistence.
        const fullMetadata=!textRehearsal&&draftMetadataEnabled(env);
        const previewModes=pagePath==='/dashboard/editor'?url.searchParams.getAll('preview'):[];
        const previewPanel=previewModes.length===1
            ? (previewModes[0]==='1'?'preview':previewModes[0]==='saved'||previewModes[0]==='appearance'||previewModes[0]==='publication'?previewModes[0]:undefined) : undefined;
        let readSite = textAudience && (introduction||ownerSetup) && user && siteSession && workspaceDraftScope &&
            (privateTextHistory || pagePath === '/dashboard/website' || (ownerReview&&previewPanel==='publication') ||
              (pagePath === '/dashboard' && (product||textRehearsal||ownerWorkspaceSetupEnabled(env)))) &&
            request.method === 'GET'
            ? () => (ownerSetup?readOwnerSite:readIntroductionSite)(env, siteSession, user.id, workspaceDraftScope) : undefined;
        if (landing && product && readSite && access !== 'unavailable' && creationQuery(url.search).has('create')) {
            const site = await readSite();
            if (site.source === 'trusted-service' && (site.state === 'private' || site.state === 'ready')) {
                const language = creationQuery(url.search).get('lang');
                const location = '/dashboard/editor' + (language ? '?lang=' + language : '') + '#profile';
                const redirect = new Response(null, {status:303,headers:{
                    Location:location,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',Vary:'Cookie',
                }});
                return session ? session.apply(redirect) : redirect;
            }
            readSite = async () => site;
        }
        if (landing && managementDuty && !personal) {
            const redirect = new Response(null, { status: 303, headers: {
                Location: '/dashboard/management', 'Cache-Control': 'private, no-store',
                'Referrer-Policy': 'no-referrer', Vary: 'Cookie',
            } });
            return session ? session.apply(redirect) : redirect;
        }
        const rendered = await requestContext.run({ dashboard, managementDuty,
            enterpriseSettings:accountWorkspace && (env.ECV_WORKSPACE_PREVIEW==='hr'||
                (url.searchParams.getAll('workspace').length===1 && url.searchParams.get('workspace')==='enterprise')),
            enterpriseWorkspace:managedEnterprise, enterprisePreview:managedEnterprise&&enterprisePreview(env,user), personalStages:workspace?.stages, recruitment:enabledStages(env), agent:agentEnabled(env), platform:platformEnabled(env), matching:matchEnabled(env), notifications:inboxEnabled(env), enterprise:enterpriseEnabled(env), talent:talentEnabled(env), accountWorkspace, failure, workspaceDraftScope,
            textRecovery:textAudience&&dashboard&&!!user?.passwordPurpose&&draftRecoveryEnabled(env),
            ownerQualificationActivity:textAudience&&pagePath==='/dashboard/editor'&&!!user?.passwordPurpose&&ownerQualificationActivityEnabled(env),
            productText:!!product&&textAudience, introduction:textAudience&&introduction, resumeText:textAudience&&resumeText, draftMetadata:fullMetadata, privateAssets, fileExperience:fileExperience&&!ownerReview, pdfShareOwner, ai:await aiMode(env,user?.passwordPurpose?user.id:undefined), historyRead, ownerFileHistory, privateTextHistory, historyPublication:historyPublicationEnabled(env), committedPublicationHistory:ownerReview&&!!privateOwner(env)?.selfPublish, publicationCandidate, textRehearsal,
            fullPublication:fullMetadata&&j6OwnerEnabled(env), publicationExample: !ownerReview&&env.USERS_MODE==='production', historyExample: env.USERS_MODE==='production', previewPanel, readSite, metadataPath:pagePath,titleLanguage:titleLanguage(request,url),workspacePath: dashboard || accountWorkspace ? pagePath : undefined,
            exhibitArt:!!(managedEnterprise&&user&&workspace?.enterprise&&!managementDuty&&artService(env,user.id)),
            user: user ? { id: user.id, email: user.email } : undefined }, () => handler.fetch(request, env, ctx));
        const response = new Response(rendered.body, {headers: rendered.headers, status: failure ? failure === 'limited' ? 429 : 503 : rendered.status});
        response.headers.set('Cache-Control', 'private, no-store');
        if(preferenceKey&&workspace?.enterprise&&request.method==='GET'&&response.ok&&
            (managedEnterprise||personal||landing&&creating)&&!request.headers.has('rsc')&&
            !request.headers.has('next-router-prefetch')&&request.headers.get('sec-fetch-site')!=='cross-site'){
            response.headers.append('Set-Cookie',rememberWorkspace(preferenceKey,managedEnterprise?'enterprise':'personal'));
        }
        if (management || managedEnterprise || landing || pagePath === '/dashboard/recruitment') {
            response.headers.set('CDN-Cache-Control', 'no-store');
            response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
        }
        if(dashboard||accountWorkspace)response.headers.set('X-Robots-Tag','noindex, nofollow, noarchive');
        response.headers.set('Referrer-Policy', 'no-referrer');
        if (request.method === 'HEAD' && response.status === 200 && workspaceDraftScope)
            response.headers.set('X-Workspace-Draft-Scope', workspaceDraftScope);
        response.headers.set('X-Content-Type-Options', 'nosniff');
        response.headers.append('Vary', 'Cookie');
        return session ? session.apply(response) : response;
    }
};
