# Example CV 独立 Staging 架构提案

状态为提议，等待项目负责人及独立安全审查。本设计从 J8 普通建站和双语文本开始，后续 S5–S13 只增加各阶段已批准的普通应用能力。Staging 记录普通回归证据，D07、B07、F06、J9 和正式上线继续使用各自的验收合同。

## 三个环境

| 环境 | 用途及所有权 | Auth、数据和私有服务 |
| --- | --- | --- |
| Development | OVH Dev 与个人开发，运行本地预览、单元和隔离集成测试 | 现有 `isolated` 使用回环应用来源、合成 Auth 和本地夹具。需要真实数据库时使用独立开发 PostgreSQL 和合成数据。 |
| Staging | Mac 管理面登记独立资源，应用开发使用专用目标执行标准浏览器测试与发布前普通回归 | 独立 Worker、HTTPS 应用来源、Supabase Hosted 项目、Auth 和数据库、私有服务、运行身份、日志及恢复点。数据由合成账号生成。 |
| Production | 正式发布与运行维护，独立审批 | 沿用经批准的正式应用来源、固定 Auth 项目、私有服务和生产权限合同。发布在其正式审批边界内完成。 |

建议长期维护同一套 Staging 配置和资源清单，资源运行窗口随实际测试安排。Supabase 使用单独的 Hosted 项目；Cloudflare 使用独立 Worker 和命名环境 `staging`。首轮用专用 HTTPS 域和测试人员准入规则。测试人员入口限制与应用内 Supabase 登录、Session 和 Owner 权限分别验证。 [Supabase 环境管理](https://supabase.com/docs/guides/deployment/managing-environments) · [Wrangler 环境](https://developers.cloudflare.com/workers/wrangler/environments/)

自动发布身份须能证明无生产写权限。Cloudflare 的 Workers Scripts Write 属于账号权限，Worker 名和命名环境只能选目标；若无法证明权限足够窄，自动发布须使用独立非生产账号。同账号的例外是由 Mac 管理面执行经单独批准的人工发布，复核账号、Worker、域名和回退目标，凭据留在管理面。 [Cloudflare API 权限](https://developers.cloudflare.com/fundamentals/api/reference/permissions/#account-permissions)

## 配置清单及维护

[配置模板](environment.example.json) 是版本化资源清单。部署时另行审查原生 Wrangler/Vite 配置与私有宿主启动配置。模板中的 `null`、空列表和 `.invalid` 地址表示待核验资源；清单默认 `USERS_MODE=disabled`，预览地址和路线均关闭。每次变更记录目标、变更人、源码 Commit、工件 SHA-256、平台生效摘要和退场条件。配置审批核对实际读回与清单，凭据只记录保管位置、归属和轮换批次。

Mac 管理面保管独立批准的目标清单，记录版本和摘要。发布前从该清单取得预期值，分别对照构建输出和平台读回。同一份构建输入及其输出不能互为批准依据。清单默认记录密钥归属、版本及保管位置，Secret 值留在原保管渠道。JWKS 轮换须审批并冻结过渡公钥集和切换窗口，确认旧钥失效后收回过渡配置。资源暂停、复用或重建后先核对 Ref、角色、绑定和恢复点再回到冒烟入口。

| 配置组 | Staging 规范 |
| --- | --- |
| Worker 与 HTTPS 入口 | 显式选择 `staging`，核对 Cloudflare 账号、Worker 名、路由与应用 Origin。环境独立声明变量、Secret、mTLS 绑定和 Durable Object。保留 host-only、Secure、HttpOnly 和现有 SameSite Cookie 策略，使用同一受控应用 Origin 发起正常业务请求。 |
| Supabase Auth | 目标 Project Ref、精确 HTTPS Auth Origin、JWT issuer、JWKS 和 publishable key 对应同一个独立项目。由可信部署配置提供，服务端保留已签名 JWT 和当前 Session 核验。Site URL、适用重定向与邮件模板均按本环境核对。若用数字 OTP，使用应用现有验码流程。 [Auth 重定向配置](https://supabase.com/docs/guides/auth/redirect-urls) |
| 私有入口 | 显式绑定 `USERS_OWNER_QUALIFICATION_HANDOFF`、`USERS_OWNER_SITE_SETUP_RPC` 和 `USERS_OWNER_DRAFT_TEXT_RPC`。Worker 只向获批地址与路由发送请求，私有服务验证专用客户端证书。浏览器入口与服务接收域分离；出站 mTLS 接收域使用 DNS-only 或其他可直达 TLS 的地址。Cloudflare 代理接收域会导致 Worker 出站 mTLS 失败。 [Workers 出站 mTLS](https://developers.cloudflare.com/workers/runtime-apis/bindings/mtls/) |
| 私有宿主与数据库 | 私有 PostgREST 继续使用受保护 Unix Socket、明确的 schema/profile 和 RPC 白名单。登记与业务凭据独立。数据库连接使用 `verify-full`，核对获批 CA、主机、角色、连接上限及固定来源。Supabase 网络限制管控 Postgres/Pooler；HTTPS Auth 与 Data API 各自核验访问和最小 ACL，包括公网 Data API 是否暴露额外 schema 或业务 RPC。 [Supabase 网络限制](https://supabase.com/docs/guides/platform/network-restrictions#limitations) |
| 本地状态和凭据 | `USERS_RECOVERY_STATE` 复用类和迁移合同，Staging 使用自己的命名空间。publishable key 在项目对账后从非版本库配置提供。HMAC、DB、SMTP 和 mTLS 私钥按使用位置进入受控保管渠道。草稿恢复若另获批准，使用独立 `USERS_TEXT_RECOVERY_KEY` 并核对清除边界。 [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) |
| 业务范围和运维 | 首轮只开放获批的登录、私人工作区、建站、双语保存与读回。保持活动续期、公开发布、调度任务、Storage 与 AI 等其他开关关闭，后续逐项审查。Staging 预留独立日志、限额、回滚版本和合成数据恢复点。 |

### 构建、发布和回退

1. 从获批 Commit 按锁定工具链构建。拟新增专用离线构建入口，给 Vite 子进程传入固定的 `CLOUDFLARE_ENV=staging`。生成闭态产物时使用独立工作目录及输出，检查生成的 Wrangler 配置，以及插件生成的 `.wrangler/deploy/config.json` 最终指向同一次构建。缺少 Staging 段、生成配置不符或指向旧产物时停止。当前 `scripts/run.mjs` 的子进程环境未传该值。 [Cloudflare Vite 环境选择](https://developers.cloudflare.com/workers/vite-plugin/reference/cloudflare-environments/) · [Wrangler 生成配置](https://developers.cloudflare.com/workers/wrangler/configuration/#generated-wrangler-configuration)
2. 在获批发布前，从展开后的配置核对账号与 Worker、路由、Secret 名称、证书绑定、DO、私有服务及 Supabase 目标，并独立比对平台读回和 SQL 工件摘要。验证上一步使用的输出目录与配置路径，部署选择与构建保持一致。资源 ID 或命名空间未明确时停在闭态，需先批准并核实预期的资源创建或绑定。仅上传指定 Staging 工件后才由获批人员切换该环境入口。
3. 发现配置漂移时先关闭 Staging 路由和写入，保全脱敏日志及请求原键，再回滚 Staging Worker 版本。数据库内容、证书、队列及其他绑定资源分别处置，恢复使用独立合成数据恢复点，并核对残余连接和凭据。 [Workers 回滚限制](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

设计审查使用仓库锁定的 Vite 插件和最小闭态 Worker 做了两次离线构建。显式声明 `env.staging` 时，生成配置包含 Staging 变量。移除该段后，构建只给出警告并返回成功，仍生成名称带 `-staging` 的 Worker，同时沿用默认变量。因此构建入口须先断言源配置确有 `env.staging`，再核对展开后的变量、各绑定和重定向文件。构建退出码与 Worker 名仅作为辅助信息。

### 离线闭态构建入口

在 `example-cv-users` 中用仓库锁定的 Node 和依赖运行 `npm run build:staging`。脚本读取独立的 `wrangler.staging.json`，先校验显式的 `env.staging` 及闭态字段，再在独立目录调用项目现有 Vite 配置。构建后对照本次 Vite 指向文件、展开的变量和绑定、服务入口及静态资产位置。配置不符时退出，清理本次临时目录。

校验通过后，命令打印独立产物目录 `.runtime/staging-builds/build-…`。目录包含 `dist/`、Vite 原始配置读回 `wrangler.readback.json` 和 `manifest.json`。清单记录两份配置的 SHA-256、每个输出文件的相对路径和 SHA-256，以及整个文件清单的 `artifactSha256`。构建读回原样留作证据，配置内原临时路径仅供追溯。产物去除了自动部署入口和生成配置的部署文件名。每次成功结果独立存放，常规构建产物仍由原入口维护。

交接后可运行 `npm run verify:staging -- <产物目录> <预先留存的-artifactSha256>`。验证会检查文件字节、路径及文件是否增减，也可省略预期摘要检查产物与随附清单是否一致。使用独立留存的摘要可核对交接对象；真实 Hosted 的目标身份和部署权限仍按各自审批核证。早期只含配置摘要的产物继续保留作历史证据，全文件核验适用于带版本 1 文件清单的产物。

定向检查可用 `node --test tests/staging-build.test.mjs`。现有 Users Required CI 自动包含该测试，可证明缺少 Staging 段时 Vite 未启动、错误产物不通过校验，以及正确构建的闭态隔离。

### 合成应用接线

从本包运行 `npm run build` 后，使用 `node --test tests/staging-candidate.test.mjs` 验证普通应用链。`staging-candidate` 只接受保留的 `.invalid` 目标、合成标识和四个专用夹具绑定。测试使用真实 SDK 调用与签名 JWT、应用私有接收器和 HMAC，邮件与数据库事务由内存夹具提供。候选私有接收器只支持进程内核验，实际监听、Hosted 目标和数据库角色另行审查。`npm run build:staging` 继续生成默认闭态工件。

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

## 下一阶段实施顺序

| 顺序 | 实施范围 | 交付与授权 |
| --- | --- | --- |
| 1. 闭态配置构建 | 用固定目标的离线入口、独立输出及纯本地测试验证配置展开、错环境、缺字段及残留配置指向。Worker 保持 `disabled` 和空路由，CI 执行构建与配置检查。 | 普通配置工作按现有 PR 门禁交付。 |
| 2. Staging 应用身份 | 提交具体目标描述符及 Worker/Auth/Owner 接线。保持生产常量与匹配条件；Staging 仅由可信启动配置加载，Worker 与私有宿主对同一项目和独立端点做精确校验。 | 先独立审查及批准身份、权限、资格和运行守卫的变更，再实施接线。 |
| 3. 独立资源与普通冒烟 | 由 Mac 管理面核对目标与权限，冻结版本和回退点，按审批绑定 Worker、Auth、私有服务、数据库和 SMTP，最后用两名合成账号验证普通编辑链。 | 实际资源及部署另外批准；首次 Hosted 结果独立记账。 |

## 实际源码范围与设计审批

本 PR 交付环境设计、配置清单模板和配置文档入口。后续实现需单独评审以下边界，尤其是目前固定正式目标的判断：

| 现有入口 | 待审设计内容 |
| --- | --- |
| [wrangler.jsonc](../../wrangler.jsonc)、[vite.config.ts](../../vite.config.ts)、[scripts/run.mjs](../../scripts/run.mjs) | 显式构建目标、生成独立 Staging 工件及部署前配置对账。当前 Worker 源配置的默认 `disabled` 路径继续保留。 |
| [config.ts](../../lib/config.ts)、[Auth Session](../../lib/auth/session.ts)、[Worker 路由](../../worker/index.ts)、[RecoveryState](../../worker/recovery-state.ts) | 审查明确的 Staging 目标描述符。使用服务端部署时确定的项目、Origin、Auth issuer 和预期绑定；固定精确匹配，拒绝请求或浏览器输入选择环境。采用单独的配置测试验证现有正式守卫。 |
| [资格转交](../../lib/business/owner-qualification-handoff.ts)、[资格接收](../../lib/business/owner-qualification-ingress.node.mjs)、[Owner Auth](../../lib/business/owner-auth.node.mjs)、[Owner RPC](../../lib/business/owner-rpc.node.mjs) | 审查同一 Staging 目标在 Worker、独立 verifier/registrar、PostgREST 和数据库的传递。保留已签名 JWT、当前 Session、独立 HMAC、精确路径、Proof 原子消费、最小 ACL 和原键回执。 |
| [Owner Setup](../../lib/site/owner-setup-server.ts)、[Introduction](../../lib/site/introduction-server.ts)、[文本编辑](../../lib/site/resume-text-server.ts) | 明确新增目标适用的功能开关、环境绑定及失败反馈，并保持站点未发布。对应 SQL 和 RLS 由独立数据库审查确定。 |

推荐在可信构建和启动配置中声明固定的 Staging 目标，在各层复核同一目标，默认闭态。生产模式保持对既有目标的精确约束。本地合成模式继续限定为回环来源。身份模型、权限合同、资格机制、运行守卫和实际部署须另行提交设计与安全审查，并独立批准。受控本机模式及其既有验收执行器保留各自用途。
