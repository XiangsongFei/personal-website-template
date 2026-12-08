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

## 文本上线前的门禁

1. **冻结目标与工件。** 绑定批准的 Hosted 项目、Auth issuer/JWKS、PostgreSQL 小版本、实际服务宿主、登记角色、Unix Socket、最终 main 和构建摘要。核查 40 段封存 SQL 的依赖图并单独审批文本所需安装批次、职责和顺序。保留闭态安装及精确回退方案。原 DigitalOcean SGP1 保留为候选，宿主变更需另外批准。
2. **验证权限及用户链路。** 在获批目标做真实注册/邮件验证到首次登录、资格与私人工作区初始化的连测。覆盖两位准入普通用户、未准入用户、匿名、跨租户、改密或撤销后的旧 Session、过期 Grant 和错配 Proof。记录适用的 J8 原生角色及 RLS 证据，按批准的时限提取关联记录。
3. **验证文本一致性。** 对双语字段、栏目标题、排序、刷新与重新登录读回取证。覆盖陈旧 revision 冲突、同原键幂等、丢回执与原键对账。写入未知时先暂停相关写入并使用原键对账，保留未保存编辑和既有保存数据。
4. **实测容量与恢复。** 在正式候选宿主锁定流量模型、并发、延迟/错误率/资源阈值及停机条件。完成阶段 1 的 15 分钟空载、30 分钟混合峰值；用同一切点恢复到独立靶，验证草稿、角色、权限、会话闭态、原键与审计，记录经批准的 RPO/RTO 和实测值。 [生产备份与恢复审批](J9-PRODUCTION-APPROVAL-PREP.zh.md)
5. **单独批准开启。** 记录受控账户、窗口、责任人、应答验证和稳定回退版本。Worker 零流量上传和手动 Promote 分开批准。越权、假成功、回执缺失或触发容量阈值即停止资格签发及写入，保留已提交草稿、原键与审计，按适用回退方案恢复 Worker 和数据路径。

文件能力另需 Hosted 专用 Storage 身份及原生 RLS/审计，需验证上传许可、独立字节校验、Seal、业务引用切换、历史版本和恢复后重新准入。恢复前后核对固定版本、字节、SHA-256 和 MIME，若平台变更版本标识，先审查引用映射和权限。 [J4 原生候选](../J4/NATIVE-CANDIDATE.zh.md)

## AI 专用项目与收费灰度审批草案

使用独立项目 `Example-CV-AI-Dev` 和受限服务账号。先冻结项目、模型/级别、当前费率、合成夹具摘要、请求次数、参与账号、时段和审批人。凭据仅交给服务端受管 Secret，限定模型与出站接口，明确轮换、撤销及费用查询职责。供应商项目预算用于告警，另外验证 API Key 的硬限额可用性及生效方式。应用使用 PostgreSQL 原键预留、并发锁及结算账本执行硬限额，覆盖预算日/月、用户额度、每用户最小间隔及全局急停。 [OpenAI 项目管理](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)

最小收费演练候选为合成账户白名单、顺序并发 1，四笔分别覆盖润色、仅依据确认事实生成、中译英、英译中。采购或创建资源、密钥发放、真实调用和生产扩大分别提交审批。US$5/日、US$30/月、四笔 US$0.36 是历史参考。审批时从当前输入/输出上限、模型费率与计数费用重新计算并冻结本次硬上限。禁止自动重派。供应商用量与本地账本须独立对账。收到未知结果后立即停发并保留预留与原键。确认账单和退场后销毁测试密钥。 [J7 Provider 预检](../GOAL-B/J7-PROVIDER-PREFLIGHT.zh.md)

## OVH Dev 验收证据

- 文本。全新合成账号通过 GoTrue 注册和私网 SMTP 验证码，登录时经原 mTLS 登记连接与 R3 Proof 自动取得资格及私人工作区。两位新用户通过真实 PostgreSQL 保存十个双语区域，刷新、退出重登和更换浏览器后读回。已检查账号未验证、资格关闭、工作区初始化拒绝、旧 Session、重复登录和跨租户路径。
- 文件。Stock Storage 1.98.0 上传并回读新旧头像、项目图及双语 PDF。停机备份与恢复复核对象字节、版本、SHA-256、MIME 和扩展属性。恢复靶的原生 Storage 和 Chromium PDF.js 渲染已取证，使用隔离 Storage 策略及浏览器适配器。V40 Owner 上传许可、Seal、引用切换、正式 J4 恢复后的 GoTrue/PostgREST 重新准入仍待同一原生环境连测。原生身份恢复用例依赖固定 Darwin 工具链及对应试验产物。业务级原键故障恢复继续保留开放状态。
- AI。V40 编辑器与 AI 工作台通过 Worker 和原生 PostgreSQL 准入账本，完成润色、基于合成事实生成、双向翻译、确认后采用并保存、撤销未保存建议。已覆盖跨租户绑定、同键重放、并发拒绝、预算拒绝、急停及一次受控供应商失败。该次失败按原键保持 UNKNOWN。真实供应商调用和费用均为零。

Linux 上已有私有字节备份用例默认运行。复跑 Stock Storage FileBackend 用例需要本机 Rootless Docker 和测试所固定摘要的镜像，入口为 `J4_TEST_ROOTLESS_STORAGE=1 node --test tests/j4-file-backup.test.mjs`，在 `example-cv-users` 目录运行。采集原生恢复身份及生产准入证据继续使用各自原有入口。
