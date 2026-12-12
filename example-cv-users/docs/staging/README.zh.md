# Example CV 独立 Staging 架构提案

状态为提议，等待项目负责人及独立安全审查。本设计从 J8 普通建站和双语文本开始，后续 S5–S13 只增加各阶段已批准的普通应用能力。Staging 记录普通回归证据，D07、B07、F06、J9 和正式上线继续使用各自的验收合同。

## 三个环境

| 环境 | 用途及所有权 | Auth、数据和私有服务 |
| --- | --- | --- |
| Development | OVH Dev 与个人开发，运行本地预览、单元和隔离集成测试 | 现有 `isolated` 使用回环应用来源、合成 Auth 和本地夹具。需要真实数据库时使用独立开发 PostgreSQL 和合成数据。 |
| Staging | Mac 管理面登记独立资源，应用开发使用专用目标执行标准浏览器测试与发布前普通回归 | 独立 Worker、HTTPS 应用来源、Supabase Hosted 项目、Auth 和数据库、私有服务、运行身份、日志及恢复点。数据由合成账号生成。 |
| Production | 正式发布与运行维护，独立审批 | 沿用经批准的正式应用来源、固定 Auth 项目、私有服务和生产权限合同。发布在其正式审批边界内完成。 |

建议长期维护同一套 Staging 配置和资源清单，资源运行窗口随实际测试安排。Supabase 采用单独 Hosted 项目，与正式项目独立。Cloudflare 采用独立 Worker 和命名环境 `staging`，应用入口使用专用 HTTPS 域，首轮只对受控测试人员开放。账号拓扑取决于获批资源，发布身份须具备可核验的独立范围。若同账号权限不能限定目标，使用独立账号边界，或由管理面手工发布。 [Supabase 环境管理](https://supabase.com/docs/guides/deployment/managing-environments) · [Wrangler 环境](https://developers.cloudflare.com/workers/wrangler/environments/)

## 配置清单及维护

[配置模板](environment.example.json) 是版本化资源清单。部署时另行审查原生 Wrangler/Vite 配置与私有宿主启动配置。模板中的 `null`、空列表和 `.invalid` 地址表示待核验资源；清单默认 `USERS_MODE=disabled`，预览地址和路线均关闭。每次变更记录目标、变更人、源码 Commit、工件 SHA-256、平台生效摘要和退场条件。配置审批核对实际读回与清单，凭据只记录保管位置、归属和轮换批次。

| 配置组 | Staging 规范 |
| --- | --- |
| Worker 与 HTTPS 入口 | 显式选择 `staging`，核对 Cloudflare 账号、Worker 名、路由与应用 Origin。环境独立声明变量、Secret、mTLS 绑定和 Durable Object。保留 host-only、Secure、HttpOnly 和现有 SameSite Cookie 策略，使用同一受控应用 Origin 发起正常业务请求。 |
| Supabase Auth | 目标 Project Ref、精确 HTTPS Auth Origin、JWT issuer、JWKS 和 publishable key 对应同一个独立项目。由可信部署配置提供，服务端保留已签名 JWT 和当前 Session 核验。Site URL、适用重定向与邮件模板均按本环境核对。若用数字 OTP，使用应用现有验码流程。 [Auth 重定向配置](https://supabase.com/docs/guides/auth/redirect-urls) |
| 私有入口 | 显式绑定 `USERS_OWNER_QUALIFICATION_HANDOFF`、`USERS_OWNER_SITE_SETUP_RPC` 和 `USERS_OWNER_DRAFT_TEXT_RPC`。应用只向各自获批的精确地址和路由发送请求。使用专用 mTLS 材料，证书端点须满足 Cloudflare 出站 mTLS 的 DNS 要求。 [Workers 出站 mTLS](https://developers.cloudflare.com/workers/runtime-apis/bindings/mtls/) |
| 私有宿主与数据库 | 私有 PostgREST 继续使用受保护 Unix Socket、明确的 schema/profile 和 RPC 白名单。登记与业务凭据独立。连接用 `verify-full`，核对获批 CA、主机、数据库、角色、连接上限和固定来源。来源规则、外部 TLS 及供应商配置按实际项目套餐核证。 |
| 本地状态和凭据 | `USERS_RECOVERY_STATE` 复用类和迁移合同，Staging 使用自己的命名空间。publishable key 在项目对账后从非版本库配置提供。HMAC、DB、SMTP 和 mTLS 私钥按使用位置进入受控保管渠道。草稿恢复若另获批准，使用独立 `USERS_TEXT_RECOVERY_KEY` 并核对清除边界。 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) |
| 业务范围和运维 | 首轮只开放获批的登录、私人工作区、建站、双语保存与读回。保持活动续期、公开发布、调度任务、Storage 与 AI 等其他开关关闭，后续逐项审查。Staging 预留独立日志、限额、回滚版本和合成数据恢复点。 |

### 构建、发布和回退

1. 从获批 Commit 按锁定工具链构建。当前 Wrangler 版本固定在 `package.json`，Vite 插件指定本包配置。供应商要求在 Vite 构建时选择 `CLOUDFLARE_ENV`，构建输出已展开成目标配置。现有 `scripts/run.mjs` 的子进程环境未传该值，Staging 构建入口须单独审查和实现。包内本地构建保持原有用途。 [Cloudflare Vite 环境选择](https://developers.cloudflare.com/workers/vite-plugin/reference/cloudflare-environments/)
2. 在发布前对比构建产物与平台读回中的 Worker 名、路由、Secret 名称、证书绑定、DO、私有服务、SQL 工件与 Supabase 目标。仅对指定 Staging 目标上传已核验产物，再由获批人员切换它的应用入口。GitHub PR 验证仍走现有流程。
3. 发现配置漂移时先关闭 Staging 路由和写入，保全脱敏日志及请求原键，再回滚 Staging Worker 版本。数据库内容、证书、队列及其他绑定资源分别处置，恢复使用独立合成数据恢复点，并核对残余连接和凭据。 [Workers 回滚限制](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

## 后续部署资源

| 资源 | 管理面交付及读回 |
| --- | --- |
| Cloudflare | 指定账号、专用 Worker 和可用 HTTPS 应用域、测试人员访问控制、独立 DO、出站 mTLS 材料、静态工件及可限定发布权限的操作身份。 |
| Supabase | 单独项目、套餐和费用额度、DB 版本、Auth issuer/JWKS、签名方式、Site URL/重定向、SMTP 与合成收件账号、TLS、固定来源、数据库备份和恢复约定。 |
| 私有后端 | 获准 Staging 宿主或隔离计算单元，独立服务进程、系统身份、固定 DB 出口、Unix Socket、日志、健康检查和停机入口。受控范围内安装已审查 SQL 及共享依赖。 |
| 身份与运维 | 独立 verifier、SCRAM registrar 和业务 PostgREST 连接身份，权限差异、密钥和证书保管、测试账户生命周期、原键对账和回收证明。 |

## 验收标准

| 检查 | 放行证据 |
| --- | --- |
| 配置完整性 | 部署工件、Mac 管理面和应用运行读回对应同一 Staging 目标。Source Commit、工件摘要、环境名、Origin、Project Ref、issuer、签名、绑定、角色、连接和 SQL 安装范围一致。未解析值、失效证书或未知归属使结果停在 BLOCKED。 |
| 环境隔离 | 本地和正式目标标识与 Staging 明确分离。用合成配置验证不匹配的项目、Origin、证书绑定和 RPC 地址在发出业务调用前失败。对获批 Staging 目标用合成账号验证无效签名或已撤销 Session 失败，Owner RPC 或业务写入计数为零。 |
| 权限与生命周期 | 业务身份和登记身份分别读回有效角色及最小权限；登记继续绑定原始 JWT、当前 Auth Session、独立 HMAC、原键回执和原子消费；租户隔离、过期、退出和撤权继续按原合同工作。轮换后核对 Staging 存量连接能精确收回。 |
| 普通应用链 | 至少完成一条合成浏览器链，包括注册或已批准的测试登录、首次工作区、正常建站、双语写入、刷新与重登读回。使用同一 Staging 项目的真实 PostgreSQL 结果佐证，核对第二账号隔离和未发布状态。 |
| 回退与记录 | 隔离执行关闭入口与写入、应用版本回退并恢复合成数据；核对现有账户、连接及原键结果。证据分别标注配置、应用、数据库与正式验收类别。 |

## 实际源码范围与设计审批

本 PR 交付环境设计、配置清单模板和配置文档入口。后续实现需单独评审以下边界，尤其是目前固定正式目标的判断：

| 现有入口 | 待审设计内容 |
| --- | --- |
| [wrangler.jsonc](../../wrangler.jsonc)、[vite.config.ts](../../vite.config.ts)、[scripts/run.mjs](../../scripts/run.mjs) | 显式构建目标、生成独立 Staging 工件及部署前配置对账。当前 Worker 源配置的默认 `disabled` 路径继续保留。 |
| [config.ts](../../lib/config.ts)、[Auth Session](../../lib/auth/session.ts)、[Worker 路由](../../worker/index.ts)、[RecoveryState](../../worker/recovery-state.ts) | 审查明确的 Staging 目标描述符。使用服务端部署时确定的项目、Origin、Auth issuer 和预期绑定；固定精确匹配，拒绝请求或浏览器输入选择环境。采用单独的配置测试验证现有正式守卫。 |
| [资格转交](../../lib/business/owner-qualification-handoff.ts)、[资格接收](../../lib/business/owner-qualification-ingress.node.mjs)、[Owner Auth](../../lib/business/owner-auth.node.mjs)、[Owner RPC](../../lib/business/owner-rpc.node.mjs) | 审查同一 Staging 目标在 Worker、独立 verifier/registrar、PostgREST 和数据库的传递。保留已签名 JWT、当前 Session、独立 HMAC、精确路径、Proof 原子消费、最小 ACL 和原键回执。 |
| [Owner Setup](../../lib/site/owner-setup-server.ts)、[Introduction](../../lib/site/introduction-server.ts)、[文本编辑](../../lib/site/resume-text-server.ts) | 明确新增目标适用的功能开关、环境绑定及失败反馈，并保持站点未发布。对应 SQL 和 RLS 由独立数据库审查确定。 |

推荐在可信构建和启动配置中声明固定的 Staging 目标，在各层复核同一目标，默认闭态。生产模式保持对既有目标的精确约束。本地合成模式继续限定为回环来源。身份模型、权限合同、资格机制、运行守卫和实际部署须另行提交设计与安全审查，并独立批准。受控本机模式及其既有验收执行器保留各自用途。
