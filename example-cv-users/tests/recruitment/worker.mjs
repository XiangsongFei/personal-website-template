import { runtime } from '../runtime.mjs';
import { env } from '../fixtures/product-text.mjs';
import { managedMode } from '../../lib/site/managed-product.ts';
import { workspaceScopeHeader } from '../../lib/editor/introduction-dto.ts';
import { fixture } from './fixture.mjs';
import assert from 'node:assert/strict';
export const origin = env.USERS_APP_ORIGIN;
export async function setup(t, stages = '8,9,10,11,12,13', siteFixture, memberRead, hr=false, pilot, editor, nativeTrial, company, previewOwner, personalGuide) {
  const origin=hr?'https://hr.example-cv.com':env.USERS_APP_ORIGIN;
  const f = personalGuide?.fixture ?? company?.fixture ?? nativeTrial?.fixture ?? editor?.fixture ?? siteFixture ?? (await fixture(t)),
    unknown = [];
  const ordinary=process.env.ECV_FILE_TEST==='ordinary';
  const paired=(ordinary||process.env.ECV_P325==='paired')&&!!siteFixture&&memberRead===undefined&&stages==='8,9,10,11,12,13';
  const mf = runtime({
    ...(personalGuide?{durableObjects:{USERS_RECOVERY_STATE:{className:'RecoveryState',useSQLite:true},
      ECV_SEEKER_METER:{className:'PersonalGuideMeter',useSQLite:true}}}:{}),
    ...(company?{
      resourcePersistencePath:company.dir,
      durableObjects:{USERS_RECOVERY_STATE:{className:'RecoveryState',useSQLite:true},
         ECV_COMPANY_STORE:{className:'CompanySite',useSQLite:true},
         ...(company.gates?{ECV_COMPANY_ADDRESSES:{className:'CompanyAddress',useSQLite:true}}:{})},
      serviceBindings:company.gates?{}:{ECV_COMPANY_REGISTRY:company.registry}
    }:{}),
    ...(nativeTrial?{
      resourcePersistencePath:nativeTrial.dir,
      durableObjects:{USERS_RECOVERY_STATE:{className:'RecoveryState',useSQLite:true},
        ECV_REVIEW_STATE:{className:'EnterpriseMaterialTrial',useSQLite:true},
        ...(nativeTrial.sameSchema?{ECV_GALLERY_STATE:{className:'PortfolioGrants',useSQLite:true}}:{}),
        ...(nativeTrial.virtual||nativeTrial.sameSchema?{ECV_COMPANY_STORE:{className:'CompanySite',useSQLite:true},
          ECV_COMPANY_ADDRESSES:{className:'CompanyAddress',useSQLite:true}}:{})}
    }:{}),
    ...(nativeTrial?.translation?{serviceBindings:{ECV_COMPANY_TRANSLATION_FIXTURE:nativeTrial.translation.reply}}:{}),
    ...(editor ? {serviceBindings:{ECV_REVIEW_SERVICE:editor.fetch}}:{}),
    ...(paired?{r2Buckets:{USERS_PRIVATE_FILE_R2:'synthetic-pause-test'}}:{}),
    bindings: {
      ...env,
      ...(personalGuide?{ECV_SEEKER_GUIDE:JSON.stringify(personalGuide.plan),ECV_SEEKER_KEY:'local-only'}:{}),
      ...(previewOwner?{ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner:(await f.account(previewOwner)).id,until:Date.now()+3600000})}:{}),
      ...(company?{ECV_COMPANY_MODE:'editor-v1',ECV_COMPANY_SITES:JSON.stringify(company.plans),
        ...(company.gates?{ECV_COMPANY_ADDRESS_MODE:'controlled-v1',ECV_COMPANY_APPROVALS:JSON.stringify(company.gates)}:{}),
        ECV_COMPANY_ORIGIN:'https://website.example.invalid',ECV_COMPANY_PUBLIC:'visitor-v1'}:{}),
      ...(nativeTrial?.translation?{ECV_COMPANY_TRANSLATION:JSON.stringify(nativeTrial.translation.plan)}:{}),
      ...(nativeTrial?.exhibit?{ECV_VIRTUAL_EXHIBIT:JSON.stringify(nativeTrial.exhibit)}:{}),
      ...(nativeTrial?.virtual?{ECV_VIRTUAL_PUBLISHER:JSON.stringify(nativeTrial.virtual),
        ECV_COMPANY_ORIGIN:'https://website.example.invalid',
        ECV_ENTERPRISE_PREVIEW:JSON.stringify({mode:'synthetic-owner-v1',owner:nativeTrial.plan.owner,until:nativeTrial.plan.until})}:{}),
      ...(nativeTrial?.plan?{ECV_REVIEW_TRIAL:JSON.stringify(nativeTrial.plan),
        ECV_REVIEW_ORGS:nativeTrial.plan.org,ECV_REVIEW_MODE:'private-v1'}:{}),
      ...(editor ? {ECV_REVIEW_ORGS:editor.orgs.join(','),ECV_REVIEW_MODE:'private-v1'}:{}),
      ...(hr?{USERS_APP_ORIGIN:origin,ECV_WORKSPACE_PREVIEW:'hr'}:{}),
      ...(process.env.ECV_CONTACT_TEST==='pg'?{ECV_CONTACT_EXCHANGE:'confirmed-email-v1'}:{}),
      ...(paired?{...(ordinary?{ECV_FILE_WORKSPACE:'owner-recruit-v1'}:{ECV_TEST_PAIR:'local-p325'}),USERS_OWNER_FILE_MANAGED_MODE:'v41-native-r2-v1'}:{}),
      ...(paired&&pilot?{...(pilot.photoMode?{ECV_FILE_PHOTO_MODE:pilot.photoMode}:{}),ECV_FILE_WORKSPACE:'private-pilot-v1',...(pilot.digest?{ECV_FILE_TEST_DIGEST:pilot.digest}:{})}:{}),
      ...(siteFixture
        ? {
            USERS_S5_SITE_MODE: 'workspace-v1',
            USERS_S5_PUBLISH_MODE: 'self-publish-v1',
            USERS_PRIVATE_TEXT_HISTORY: 'private-text-v1',
          }
        : {}),
      USERS_RECRUITMENT_STAGES: stages,
      ...(memberRead === undefined ? {} : { USERS_RECRUITMENT_TASK_ACCESS: memberRead }),
      USERS_PRODUCT_TEXT_MODE: managedMode,
      USERS_PRODUCT_RPC_SECRET: f.secret,
    },
    async outboundService(req) {
      const u = new URL(req.url);
      if(personalGuide&&req.url==='https://api.openai.com/v1/responses'){
        assert.equal(req.method,'POST');
        assert.equal(req.headers.get('authorization'),'Bearer local-only');
        return personalGuide.simulate(await req.json());
      }
      const allowed = [
        '/auth/v1/user',
        '/auth/v1/token',
        '/auth/v1/logout',
        '/rest/v1/rpc/ecv_account_text_v1',
        '/rest/v1/rpc/ecv_recruitment_v1',
        ...(siteFixture ? ['/rest/v1/rpc/ecv_s5_owner_v1'] : []),
      ];
      if (
        !allowed.includes(u.pathname) ||
        u.origin !== env.USERS_SUPABASE_URL ||
        req.headers.has('cookie')
      ) {
        unknown.push(u.pathname.startsWith('/auth/') ? 'auth' : 'unexpected');
        return new Response(null, { status: 503 });
      }
      const path = u.pathname.replace(/^\/auth\/v1|^\/rest\/v1/, '') + u.search;
      const raw = await req.text();
      const token = req.headers.get('Authorization')?.slice(7);
      const r = await f.wire(
        path,
        req.method,
        raw ? JSON.parse(raw) : undefined,
        token,
      );
      if (r.status === 204) return new Response(null, { status: r.status });
      return Response.json(r.body, {
        status: r.status,
        headers: { 'X-Supabase-Api-Version': '2024-01-01' },
      });
    },
  });
  t.after(async () => {
    await mf.dispose();
    assert.deepEqual(unknown, []);
  });
  async function session(tag, signup = true, activeWorker = () => mf) {
    await f.login(tag, signup);
    let scope;
    const jar = new Map();
    async function visit(
      path,
      data,
      method = data ? 'POST' : 'GET',
      extra = {},
    ) {
      const response = await activeWorker().dispatchFetch(origin + path, {
        method,
        redirect: 'manual',
        headers: {
          Cookie: [...jar].map(([key, v]) => key + '=' + v).join('; '),
          ...(scope ? { [workspaceScopeHeader]: scope } : {}),
          ...(data
            ? { Origin: origin, 'Content-Type': 'application/json' }
            : {}),
          ...extra,
        },
        ...(data ? { body: data instanceof Uint8Array ? data : JSON.stringify(data) } : {}),
      });
      for (const line of response.headers.getSetCookie()) {
        const part = line.split(';')[0],
          i = part.indexOf('='),
          name = part.slice(0, i);
        if (/Max-Age=0(;|$)/.test(line)) jar.delete(name);
        else jar.set(name, part.slice(i + 1));
      }
      return response;
    }
    const r = await visit('/api/account/login', f.credentials(tag));
    assert.equal(r.status, 200, 'account login');
    const account=await r.json();
    assert.ok(account.workspace === 'ready', 'signed workspace');
    const h = await visit(hr?'/dashboard/enterprise':'/dashboard/editor', undefined, 'HEAD');
    scope = h.headers.get(workspaceScopeHeader);
    assert.ok(scope?.length === 64, 'scope');
    return { visit, scope, preview:account.enterprisePreview };
  }
  return { ...f, session, mf };
}
