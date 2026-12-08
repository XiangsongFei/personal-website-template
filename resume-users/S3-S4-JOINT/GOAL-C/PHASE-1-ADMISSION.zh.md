# Goal C 阶段 1 有限灰度准入草案

Goal C 保持 Active。S5 暂缓，J8 尚未正式准入，J9 正式容量为 0/6。文本阶段 1 可在本阶段门禁齐备后单独申请。审批范围限首登建立私人工作区、资料与十个双语文本保存区、私人草稿及预览。每位用户需主动确认后才进入公开建站流程。文件、AI、公开发布、分享及 Outbox 使用各自门禁。

## Hosted R3

工单 **SU-586468** 仍为 BLOCKED。截至北京时间 2026-12-08，已连接邮箱中只有收件回执。待供应商确认目标 Free 项目的 Direct PostgreSQL 能否验证专用客户端 CA 并把证书主体绑定到登记登录角色，以及允许的 SAN/CA 配置、证书轮换、来源限制及撤销后终止连接。Direct 的 IPv6 路径和服务端 TLS 可达性只证明传输可用。 [Supabase 连接方式](https://supabase.com/docs/guides/database/connecting-to-postgres) · [SSL Enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)

原合同要求服务端验证原始 JWT 与实时 Auth Session，通过独立 HMAC 签发绑定用途、租户、UID、SID、签发代次和期限的登记 Proof。登记连接的 `session_user` 为独立登录角色，仅继承登记执行权限。数据库原子核验并消耗 Proof、核验改密水位、授予或拒绝短期业务资格，并保留原键回执。业务连接独立，原始 JWT 通过受保护的 PostgREST Unix Socket 送入数据库。数据库审计须能按请求 ID 关联登录角色、有效角色、RLS、SQLSTATE 和应答原键。 [R3 信任边界](../../../example-cv-users/docs/s3/R3-TRUST-BOUNDARY-ADR.md)

| 方案 | 继续评估的条件 |
| --- | --- |
| Direct PostgreSQL 客户端证书 | 优先保留原合同。需供应商确认 Free 支持，再在获批隔离 Hosted 目标验证私有 CA、服务端名称校验、证书主体映射到专用角色、有效角色及存量连接退场。 |
| Direct PostgreSQL 专用角色及密码 | 受支持的连接方式候选。需架构审查批准凭据边界变化。用独立最小角色、来源限制、完整服务端 TLS 校验、受控 Secret、短连接、轮换及按原生身份终止存量连接。在隔离 Hosted 目标验证目标套餐的网络约束和数据库归因。 |
| 专用服务端 RPC | 仅在专用服务身份可被数据库验证的前提下评估。收敛到登记函数，沿用有限 ACL、独立 HMAC、Session 实时核验及原键契约；验证调用者归因、撤权和原子消费。浏览器和共享管理身份均无登记权限。 |
| Database Token Access | 官方 Public Alpha 支持 Direct 与 Shared Supavisor。令牌作为登录凭据，绑定成员规则、数据库角色、有效期及网络。启停会中断 Shared Supavisor 的口令和令牌连接，Direct 保持开放。令牌到期、撤销或成员规则收紧通常只影响新连接；Direct 存量连接须另外终止，Shared 事务池还可能波及其他会话。仍需确认 Free 目标资格、无人值守短期发放、专用原生角色和精确退场能力。生产保持禁用。 |

[Database Token Access 官方合同](https://supabase.com/docs/guides/platform/database-token-access) · [PostgreSQL 自定义角色](https://supabase.com/docs/guides/database/postgres/roles)

## Direct SCRAM 闭态发布候选

短期 S3 Pro 项目已验收 Direct SCRAM、真邮件注册、R3、私人工作区和十个双语文本区。正式 Free 项目仍须按实际目录、连接策略与 Auth 合同单独验收。浏览器验收使用隔离接线。正式接收器仍需适配专用 schema 和资格意图 RPC，接通独立 verifier，并核验原 Stage 33 改密水位或经批准的等效合同。

`render-goal-c-text-candidate.mjs` 从交接目录 `sql/stages` 按封存摘要离线渲染 **01–08、10–12**。执行时仅生成带目标 Ref、PG 17.12、顺序和派生摘要的工件。Stage 01–08 提供角色、RLS、Proof 及文本运行基线，Stage 10–12 提供十区保存和回执。隔离身份、日期已过期的闭态会话策略、私人工作区、文本和只读 Worker RPC 作为单独覆盖层。Stage 39 的工作区函数从固定摘要提取，完整 Stage 39/40 及其发布和激活依赖另行核验。此前 29 段链路的剩余 18 段证据保留；共享表、续期、主动激活、公开发布、文件、恢复和 AI 的适用依赖随正式接线和范围补审。 [离线生成入口](../../../example-cv-users/scripts/s36-hosted/render-goal-c-text-candidate.mjs)

默认保留平台函数 ACL。若正式目录确有 Hosted 已验证的 `ensure_rls` 基线，另批后可把 `--include-platform-acl` 的补丁与身份覆盖层同事务审核。补丁仅撤销指定事件触发器函数的公共执行权限，并回滚用于验证自动 RLS 的临时表。执行前通过 `db.<ref>.supabase.co` Direct 和 `verify-full` 核对目标、版本、当前目录及恢复切点，包含无目标行可检验的 Stage 01 和 02。每段记录 SQLSTATE 和提交状态。退场必须停签、闭合业务和写入、核对原键、按原生身份终止存量连接并撤销凭据；`overlay-04.sql` 只负责试验角色和 Proof 退场。若曾采用平台 ACL 补丁，按批准的原 ACL 和自动 RLS 行为独立复核恢复。

专用 PostgREST 启动器只请求核准项目 Auth 的固定 JWKS 路径，拒绝重定向并核对批准的公钥集摘要 `SHA-256(JSON.stringify({keys: response.keys}))`。数据库连接使用 `verify-full` 及已锁定路径、权限和文件摘要的 CA，Unix Socket 和数据库角色分别核证。单实例连接池与 API 角色上限均为 2，重启交叠和多实例须在同一总额内计量。Worker 原有签名验证与 `/user` 回查继续适用。正式接收器需审核请求 profile、业务 RPC 白名单、当前 Session 核验、钥匙轮换和独立紧急停止。 [专用 PostgREST 启动器](../../../example-cv-users/scripts/s36-hosted/goal-c-text-postgrest.mjs)

## 正式 Free 网络及恢复验收

1. 在 Mac 用管理面只读导出当前 IPv4/IPv6、SSL Enforcement、Auth 会话与 SMTP 配置摘要。冻结固定管理来源和候选宿主双栈出口，验证存量服务及连接池依赖和回退权限。验证正式 Auth 配置时采用脱敏摘要和受控账号，凭据留在原安全边界。
2. 在获批隔离目标，从批准来源用专用登录和 `verify-full` 成功认证。用受控白名单外出口发起到同一 Direct/池端点的连接，只验证拒绝和平台观察，无需从白名单外发送生产密码。分别留证实际适用的地址族和 SSL 关闭时的拒绝。
3. 在隔离目标模拟错误来源配置。由独立 Mac HTTPS 管理面恢复完整清单和 SSL 状态，回读配置并再次验证批准连接与白名单外拒绝。正式应用前单独批准网络改动，在停机窗口保留同一回退路径。

## 文本上线前的门禁

1. **冻结目标与工件。** 绑定批准的 Hosted 项目、Auth issuer/JWKS、PostgreSQL 小版本、实际服务宿主、登记角色、Unix Socket、最终 main 和构建摘要。核查 40 段封存 SQL 的依赖图并单独审批文本所需安装批次、职责和顺序。保留闭态安装及精确回退方案。原 DigitalOcean SGP1、从封存恢复的宿主或独立替代宿主均可进入审批。
2. **验证权限及用户链路。** 在获批目标做真实注册/邮件验证到首次登录、资格与私人工作区初始化的连测。覆盖两位准入普通用户、未准入用户、匿名、跨租户、改密或撤销后的旧 Session、过期 Grant 和错配 Proof。记录适用的 J8 原生角色及 RLS 证据，按批准的时限提取关联记录。
3. **验证文本一致性。** 对双语字段、栏目标题、排序、刷新与重新登录读回取证。覆盖陈旧 revision 冲突、同原键幂等、丢回执与原键对账。写入未知时先暂停相关写入并使用原键对账，保留未保存编辑和既有保存数据。
4. **实测容量与恢复。** 在正式候选宿主锁定流量模型、并发、延迟/错误率/资源阈值及停机条件。完成阶段 1 的 15 分钟空载、30 分钟混合峰值；用同一切点恢复到独立靶，验证草稿、角色、权限、会话闭态、原键与审计，记录经批准的 RPO/RTO 和实测值。 [生产备份与恢复审批](J9-PRODUCTION-APPROVAL-PREP.zh.md)
5. **单独批准开启。** 记录受控账户、窗口、责任人、应答验证和稳定回退版本。Worker 零流量上传和手动 Promote 分开批准。越权、假成功、回执缺失或触发容量阈值即停止资格签发及写入，保留已提交草稿、原键与审计，按适用回退方案恢复 Worker 和数据路径。

文件能力另需 Hosted 专用 Storage 身份及原生 RLS/审计，需验证上传许可、独立字节校验、Seal、业务引用切换、历史版本和恢复后重新准入。恢复前后核对固定版本、字节、SHA-256 和 MIME，若平台变更版本标识，先审查引用映射和权限。 [J4 原生候选](../J4/NATIVE-CANDIDATE.zh.md)

## 阶段 1 提交审批的执行顺序

| 时点 | 操作与进入条件 |
| --- | --- |
| 可提前冻结 | 正式宿主由批准时的实际运行环境决定。原 SGP1、从封存恢复的实例或独立替代实例适用同一入场清单。OVH Dev 继续作为合成验证环境。冻结最终 main、Worker 及接收器工件、证书公钥指纹、环境绑定和退回 V40 的已验证版本。 |
| 可提前审依赖 | Dev 已闭态装入 29 段候选范围，按段号顺序为 **01–08、10–13、15–18、21–25、30–34、38–40**。逐段匹配 40 段登记表中的原始 SHA-256 和字节数，复验资格、私人工作区、草稿、发布、文件和 AI 门禁闭合。08 提供文本运行表，16 检查 15 的闭态 AI 配置表，34 经 23/24 检查发布定义，39 检查 38 的失效回执，23 还依赖 18/21/22 等文件和恢复目录。共享依赖保持关闭。33 的 Auth 水位触发器激活和 34/39/40 的运行放行分别审查。正式安装仍须结合目标目录、版本和权限冻结实际范围并批准。 |
| R3 通过后才能执行 | 冻结 Approved Hosted 项目及 Auth/PG 身份，先核对恢复切点及停机处置，再按经批准的 SQL 顺序闭态安装。配置 R3 资格接收器、独立私有 PostgREST Socket、`owner-setup` 和草稿文本接收器。Worker 阶段绑定 `USERS_OWNER_QUALIFICATION_HANDOFF`、`USERS_OWNER_SITE_SETUP_RPC` 与 `USERS_OWNER_DRAFT_TEXT_RPC`，模式分别使用 `owner-r3-v1`、`owner-workspace-v1`、`owner-v1` 文本。仅在核准范围开放读写与首登。会话续期独立验证后才启用其活动边。 |
| 功能及负测 | 核准两位进入灰度的普通账户及一个未准入对照。完成真实 Hosted 注册邮件、身份校验、两个私人工作区、共享环境隔离和一轮双语草稿写入／读回。覆盖旧会话、未准入、匿名、跨租户、并发 revision 与原键故障对账。只使用获批准的最小试件。 |
| 正式容量 | 用批准的服务组合在拟正式宿主运行 15 分钟空载与 30 分钟混合峰值。执行前冻结并发、读写占比、连接预算、请求延时和成功率目标，以及 CPU/内存、错误和停机阈值。保留服务和数据库原生归因、响应分布和失败明细。数值阈值待实际宿主与业务负责人批准。 |
| 恢复与停发 | 同一备份切点恢复到独立目标并核对身份、草稿、闭态权限、原键及审计。现场演练先停资格签发，再停写入，再独立观察最后提交回执和残留连接。保留已写数据及未决键，核对 Worker 能回退至最后核准构件；RPO/RTO 按审批明确并保留实测。 |
| 灰度入场 | 首批仅 A/B 两个获批账户，白名单和时间窗必须先冻结，未准入账户继续作为对照。零流量上传、实际环境功能检查及有限 Promote 分开批准。由指定责任人核对开关、暂停信号、现行版本和回退演练。 |

正式宿主尚未确认，验收须绑定最终选中的宿主。付费 Storage、AI、公开发布、访客、分享和 Outbox 各自留在闭态。 [SGP1 服务装配](../../../example-cv-users/ops/sgp1/README.md) · [R3 架构与 Dev 实证](R3-AUTHENTICATION-DECISION.zh.md) · [AI 审批包](AI-PAID-VALIDATION.zh.md)

## 封存后恢复或替换宿主

- 封存申请单独记录原实例、快照和卷的标识、可用区域、保留期限、费用、加密与恢复责任。保留实例外的 DNS、VPC、防火墙、服务配置与工件清单。恢复后的实例 IP 来自实际网络，DigitalOcean 磁盘快照不保留实例 IP 与设置。 [DigitalOcean 快照恢复](https://docs.digitalocean.com/products/snapshots/how-to/create-and-restore-droplets/) · [IP 与快照](https://docs.digitalocean.com/support/do-snapshots-retain-the-ip-address-of-the-droplet-they-were-created-from/)
- 恢复或替换后先保持门禁闭合。独立回读新的入站和出口 IPv4/IPv6、DNS 与 SNI、Cloudflare 路由、回环和 Unix Socket 权限、出站来源限制与 DB 的实际直连目标。验证新的 PostgreSQL 客户端来源、TLS CA 链和 SAN、Worker 到接收器 mTLS 指纹、证书有效期及轮换与旧源撤销。
- 重新核对服务账号、UID/GID、容器或 systemd 隔离、数据库登记/业务角色及精确 ACL、Secret 加载与替换。关闭任何只属于原宿主的可信入口。冻结审核后的 Commit、Tree、Worker 和服务工件摘要、包锁和配置，先验证闭态启动及失败安全。
- 从实际候选宿主重新运行负测、15 分钟空载和 30 分钟混合峰值，并保留恢复点、回退版本、撤权、停发及 RPO/RTO 证据。容量成绩、网络和凭据验收与具体宿主绑定。申请发布时点名获准宿主及退场责任人。

## AI 专用项目与收费灰度审批草案

使用独立项目 `Example-CV-AI-Dev` 和受限服务账号。先冻结项目、模型/级别、当前费率、合成夹具摘要、请求次数、参与账号、时段和审批人。凭据仅交给服务端受管 Secret，限定模型与出站接口，明确轮换、撤销及费用查询职责。供应商项目预算用于告警，另外验证 API Key 的硬限额可用性及生效方式。应用使用 PostgreSQL 原键预留、并发锁及结算账本执行硬限额，覆盖预算日/月、用户额度、每用户最小间隔及全局急停。 [OpenAI 项目管理](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)

最小收费演练候选为合成账户白名单、顺序并发 1，四笔分别覆盖润色、仅依据确认事实生成、中译英、英译中。应用单次窗口拟锁定 US$0.30，按当前 Standard 费率及计数预留估算 US$0.26308975。采购或创建资源、密钥发放、真实调用和生产扩大分别提交审批。禁止自动重派。供应商用量与本地账本须独立对账。收到未知结果后立即停发并保留预留与原键。确认账单和退场后销毁测试密钥。 [AI 收费验证审批包](AI-PAID-VALIDATION.zh.md)

## OVH Dev 验收证据

- 文本。全新合成账号通过 GoTrue 注册和私网 SMTP 验证码，登录时经原 mTLS 登记连接与 R3 Proof 自动取得资格及私人工作区。两位新用户通过真实 PostgreSQL 保存十个双语区域，刷新、退出重登和更换浏览器后读回。已检查账号未验证、资格关闭、工作区初始化拒绝、旧 Session、重复登录和跨租户路径。
- 文件。Stock Storage 1.98.0 上传并回读新旧头像、项目图及双语 PDF。停机备份与恢复复核对象字节、版本、SHA-256、MIME 和扩展属性。恢复靶的原生 Storage 和 Chromium PDF.js 渲染已取证，使用隔离 Storage 策略及浏览器适配器。Linux 恢复靶重新准入和源端 Owner 文件链路均已取得下列证据。
- AI。V40 编辑器与 AI 工作台通过 Worker 和原生 PostgreSQL 准入账本，完成润色、基于合成事实生成、双向翻译、确认后采用并保存、撤销未保存建议。已覆盖跨租户绑定、同键重放、并发拒绝、预算拒绝、急停及一次受控供应商失败。该次失败按原键保持 UNKNOWN。真实供应商调用和费用均为零。

Linux 上已有私有字节备份用例默认运行。复跑 Stock Storage FileBackend 用例需要本机 Rootless Docker 和测试所固定摘要的镜像，入口为 `J4_TEST_ROOTLESS_STORAGE=1 node --test tests/j4-file-backup.test.mjs`，在 `example-cv-users` 目录运行。采集原生恢复身份及生产准入证据继续使用各自原有入口。

## Linux J4 恢复补测

已使用 PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、Stock Storage 1.98.0 在 OVH Dev 复跑先前两条平台跳过用例，分别验证不同集群的目录恢复，以及真实登录及恢复数据库授权。独立恢复靶的 Worker 同时从 Stock Storage 读取并核对了四个固定对象版本（头像、项目图、双语 PDF）。恢复后的新 Session 登记、匿名拒绝、注销后的拒绝、撤 Grant 后仍在线会话的拒绝，以及退场后的零会话、零刷新令牌和零数据库/Storage 客户端均通过。原 Darwin 及其工具链入口保留。Linux 这轮未运行恢复靶的 Safari 浏览器附件用例。

源基线由既有 J4 夹具生成了受保护的对象字节和目录、回执及引用历史。此前负测已验证无独立写入见证时 Seal 保持 `pending`，引用该文件返回 404。

从 `example-cv-users` 目录使用 Rootless Docker。先把 `tests/fixtures/stage-j4-linux-tools.sh` 中锁定的四个镜像摘要拉到本机。脚本仅从镜像提取二进制及依赖到私有 `.runtime`，运行原有 J4 测试。

```bash
fixture=$(bash tests/fixtures/stage-j4-linux-tools.sh)
J4_LINUX_TOOLS="$fixture/tools.json" J4_LINUX_STORAGE_SOURCE="$fixture/stock" \
  J4_TEST_RESTORE_STORAGE=1 J3_REHEARSAL_DIST=dist \
  node --test tests/j4-catalog-recovery.test.mjs tests/j4-restore-identity.test.mjs
```

## Linux J4 Owner 源端连测

北京时间 2026-12-08 在同一套 OVH Dev 隔离 PostgreSQL、GoTrue、PostgREST 和 Stock Storage 1.98.0 上通过。临时私网测试接入使用独立 Storage 写入身份、有期限且绑定请求的租约和独立只读见证角色，调用现有 Owner 服务、SQL 和上传验证器。

- 按 Owner 许可上传原头像和替换头像。分别从 Storage 和 PostgreSQL 日志关联实际请求与提交事务，由独立身份读取两个固定的原生 Storage 版本，并核对字节、SHA-256、MIME 和绑定身份。两次 Seal 均在 PostgreSQL 落库。
- 第二次 Seal 提交后模拟响应丢失，首个响应为 `503 unknown`。按同一上传键读回 `ready`，重放返回同一资产。按引用原键确认头像由修订 1 切换至修订 2，旧版本和两条引用历史均保留。相同引用键重放成功，过期修订返回 409，跨租户引用返回 404，撤销后同键读回返回 403。
- 终态核对为两个实际 Storage 对象、两个不同原生版本、两条独立观察记录、两个可用资产和两条引用历史。实验结束时上传、引用、业务资格和临时登录均已关闭，未过期租约为零。

本轮复核聚焦两版合成 PNG 的 Owner 链路。原有 13 项 J4 测试沿用既有证据。Hosted 仍需为部署包提供获准的 Storage provider，并单独验证原生身份、审计和恢复。 [Owner 上传服务合同](../../../example-cv-users/ops/sgp1/README.md)
