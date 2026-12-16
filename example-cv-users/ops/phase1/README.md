# Goal C 文本阶段 1 正式闭态装配

使用合并后批准的源码、依赖锁和 Node 24.22.1，冻结 PostgREST 16.6 的供应链摘要。服务目录假设为 /opt/ecv/current。生产上线需单独批准，闭态清单不授权连接、安装、改密触发器激活、资源采购或流量切换。

## 宿主和边界

- 三个普通 Linux 服务用户分别运行接收器及签发/验签、私有 PostgREST 和 SCRAM 登记。接收器只有 HMAC 及 verifier 凭据，PostgREST 只有 API 登录，registrar 只有登记登录。登记输入是已验证的原始 Proof 字段，registrar 不接触 HMAC、JWT、verifier 或业务登录凭据。核对不同服务的 systemd 凭据视图、账号、进程权限和文件属主。原始凭据目录必须由 root 管理，服务用户只可读 systemd 注入到自己单元的副本。
- API runtime 目录和 socket 父目录均为 0750，socket 为 0660。接收器仅加 API 组，挂载只读。PostgREST 以活体 JWT 核对原生连接角色、请求角色、目标与实时版本，完成后才交付只读就绪标志。管理员须按实际权限记录 API UID/GID。Registrar socket 由 systemd 创建且仅接收器 UID 可连接，固定描述符交给独立 registrar。
- API 与两个原生身份使用 Direct SCRAM、固定项目 DNS、CA 摘要及完整主机名校验。PostgREST 连接池和角色限制均为 2。配置一台 API 实例，重启前确认旧连接已退出。新启动令牌使用该窗口内的批准账号从密码登录取得，保留在服务凭据目录，重启前更新；不得复用过期令牌或提交到构建。
- HTTPS 接收器使用 127.0.0.1 的 9441、9442、9443 及各自 Worker 客户端证书指纹。Worker 绑定依次为 USERS_OWNER_QUALIFICATION_HANDOFF、USERS_OWNER_SITE_SETUP_RPC 和 USERS_OWNER_DRAFT_TEXT_RPC。保留 V40；工作区 API 只查状态。新资格只接受新密码登录。候选默认关闭活动续期，五分钟资格窗到期后需要重新完成密码登录。若另经审批，接收器的 activityEnabled、Worker 的 owner-r3-v1 活动模式及 pilot 行的 activity_enabled 均须显式开启。已准入的同一 Session 只能通过可见编辑区域的输入续期，空闲期限仍为五分钟，最长从密码 Session 创建起 30 分钟。发布、分享、文件及 AI 各自保持闭态。旧接收器与新接收器的同端口切换按顺序执行。
- 接收器 settings 包括 enabled、projectRef、serverVersionNum、caSha256、postgrestUid、postgrestGid、qualificationPeer、setupPeer、textPeer。三个 enabled 服务需要按已审核 unit 交付各自凭据。禁止将三个 DB 密码互用。证书、来源白名单、角色、PostgREST 公钥集摘要和站点绑定按审批锁定。

## 数据库安装与切换

1. 用 render-goal-c-phase1.mjs 按封存目录和明确 Ref 离线生成。阶段 01–08、10–12 复用 Hosted 已验收基线，Stage 33 作为必需的共享凭据依赖。Stage 39 只取经摘要锁定的私人工作区函数。其余原 29 段范围分别供元数据、续期、激活、发布、文件和恢复，当本轮适用范围扩展时才复核。原 40 段与摘要保留原字节。
   正式 Free 项目读到 PostgreSQL 17.11.0.003 时加 `--pg-version=170011`。核对 manifest 的版本与生产实时 `server_version_num` 一致，将同一数值部署至 root 管理的 `phase1/db-version` 及接收器 `settings.serverVersionNum`。PostgREST 的就绪文件由原生活体检查完成后写入，接收器在版本不符时拒绝启动。数据库小版本变化时重新生成、审查并冻结工件。
2. 批准前各服务关闭。由独立管理面读回生产小版本、Ref、Direct 来源、SSL、Auth/SMTP、角色和目录，核对备份切点、排除来源和回退。使用 Direct verify-full 检查目标，按 manifest 的 installOrder 逐段用 ON_ERROR_STOP 执行、核对提交与摘要。闭态候选不会安装 Auth 触发器或允许角色登录。平台默认公共 EXECUTE 差异只在审批明确时使用可选 ACL 补丁。
3. 核准后可执行单独的 watermark activation。Stage 33 的触发器取 Auth 密码变更提交的水位。其全局事务锁也影响非试点密码变更与恢复，须先量化并审批该影响。只允许水位激活后的 Session。验收 Session 未物理删除时，验证登记、Proof 及读写均拒绝；核对独立回执。未开启或停用了触发器的候选保持拒绝。
4. 由批准的操作者记录最多两个已确认账户 UID、专用签名代次和窗口。留存生成签名记录的来源、轮换方式、每个独立 SCRAM 登录有限期凭据和确切 ACL。只在准入账号和时间窗下执行 phase1-open.sql。API 后启动接收器，向 Worker 零流量上传，按获批账号取证。切换和扩大流量须另批。原活动会话、未准入账户及过期时间窗皆拒绝，原键不重派。

## 监测、停发与恢复

- 只在选定正式宿主运行 15 分钟空载与 30 分钟混合峰值。冻结两个合成账号的读写比例、并发、丢回执、重新登录、改密和停发场景，记录池等待、P95/P99、资源峰值、数据库连接、原键准确率和原生归因。阈值与 RPO/RTO 由批准的业务负载及宿主预算确定。越权、假成功和丢回执且无法对账立即停发。
- 业务资格到期不会结束 Auth Session。若另经审批配置独立 Worker Secret USERS_TEXT_RECOVERY_KEY（32 字节随机值，以 64 位小写十六进制表示），浏览器可以在原标签页 AMR 为密码登录且数据库重新核准站点后解封临时草稿。每账户和站点派生独立 AES-GCM 密钥，只返回到匹配的 Session，不在浏览器持久化。密文最长存活一小时，确认保存、撤销编辑、换账号后恢复入口发现不匹配、以及过期后读回时清除。用户可选择在同一标签页重新登录，恢复从未提交的草稿。旧会话未确认的原键或版本冲突不自动重派。关闭标签页、存储被禁用、轮换 Secret 或加密未完成时，应先保留副本。
- 正常退场先从 Worker 停手并保留短的原键只读对账窗口，再关闭接收器和 registrar socket。紧急退场先执行 phase1-stop.sql，同一事务关闭签发及写入、撤试点和角色登录，提交后按独立复读的原生元组精确撤销存量连接。任何连接残留均报告失败。业务数据、水位与原键保留。BindsTo/Conflicts 和接收器具体顺序仍须在正式宿主验证。
- 独立恢复目标记录实际主机和集群身份、项目、PG 版本、恢复切点及原目标的脱敏原键索引。保持网络隔离，在目标上核对闭态读回、撤去旧凭据，检查 Owner 数据与水位。已提交 XID 依赖原集群；目标上的事务证明需重新采集。用 phase1-reconcile.sql 逐请求核对准确的 actor、SID、站点及原键，摘要不匹配或无法授权读取保持 UNKNOWN。恢复后批准新的 Session、签名代次和独立凭据。Worker 可以回退至批准的 V40 绑定，数据库恢复留在独立审批路径。
- Stock Storage 可评估与后端同宿主。使用另一 UID、凭据目录、数据库身份、网络白名单、对象存储路径、systemd 资源预算和恢复切点。先验证混合负载及独立恢复，之后再决定是否需要新机器。AI 和额外文件能力没有阶段 1 依赖。

### 停发后的断连

仅在获批目标上用独占、新建的 Direct TLS 连接、verify-full、已核实的 CA 和 `psql -X -v ON_ERROR_STOP=1` 一次执行完整的 `phase1-stop.sql`。不得经池化连接、拆段重连或把脚本包入另一个事务。第二段先核对本次连接、目标和角色连续性，取得与开窗共用的事务互斥，再核对闭态、既有信号权限和原生连接元组。会话标记仅用于检测换连接，不能证明授权。核对前不得补授缺少的权限。

首段已提交而第二段失败时保持入口关闭，保留错误及残留连接清单。由独立观察方复读闭态并核对角色、证书、来源和连接归属，重新批准后才可在新连接从头执行。不得以已提交或连接数零代替实际非零连接撤权、独立恢复及非试点改密验证。

以目标库和专用登录角色 OID 确定撤权范围。客户端可改的 application_name 只作差异告警，不记录原值，不允许阻止已归属连接的撤权。不得向其他库的连接发信号。跨库残留会使终检失败，必须另行核对处置。

## 私人工作区离线核对

`private-workspace.mjs` 的 `await mapPrivateWorkspace(input, observed)` 只比较一个切点的一位 Owner 和一个私人站点。输入须为合成资料。模块没有数据库客户端、文件导入、归档、签署或恢复操作。独立来源、跨切点比较、备份、保管与恢复验收归 S6。不可把本地两份输入视为独立签收。

- 业务投影 `input` 和旁证 `observed` 都标记 `kind='synthetic'`，共用小写 UUID `cutId`。源端按单站过滤，使用原表列名，见 [合成记录样例](../../tests/fixtures/phase1-private-workspace.mjs)。`site`、`site_publication`、`section_state` 各为单行。成员、语言、域名、发布地址、设置、修订、回执和审计为数组。无域名、无发布地址和无设置须分别提供空数组。PostgreSQL 修订列接受安全整数或规范十进制字符串，计数只接受 0 或字符串 `0`，嵌套回执和正文的 JSON 类型保持不变。第 0 版 `payload_text` 是观测到的 JSONB 文本字节对应的字符串，不能用重新序列化的正文替代。实际数据库原件和生命周期不在本版本支持范围。
- 旁证包含 `siteId`、`ownerId`、十项 `heads`、独立的 `operations` 清单与 `closed`。每个栏目读回含 siteId、section、revision、content。介绍使用 entries 聚合，其余九区沿用编辑器线格式。每条旁证操作含输出操作的全部字段及仅在内存比较的 actorSid。须独立保留包括无变化提交在内的已知原键，不能从待核对的同一行反推旁证。
- `closed` 要求 scopeRows、activeGrants、loginRoles 和 backendConnections 均为数字 0，businessEnabled、proofVerifierReady、textEnabled、publicationEnabled、publicReadEnabled 和 outboxEnabled 均为 false。watermarkEverActivated 单列观测；credentialWatermark 是 UTC Unix 微秒十进制字符串，明确观测无水位行才传 null。缺少证据时不能用默认值填充。非零连接实际撤权、角色与 ACL 归属、时间窗、密钥代次和独立观察仍须另证。
- `phase1-private/v1` 的成功状态仅为 `SYNTHETIC_MATCH_CLOSED`。缺少所需集合、观测或回执时为 UNKNOWN，内容矛盾、格式错误或边界不符为 MISMATCH。所有结果均为 `executable=false`。失败不输出输入明细。对账数据含受限站点、Owner、原键和摘要，不得直接写监测日志。
- 初始化 `create_site` 限私人准备语义，第 0 版以初始化记录和原生正文摘要核对。`save_text_draft` 与原内容相同时保留回执而不新增修订或变更审计。其余九区 `save_resume_text` 按栏目各自递增，回执摘要由应用原有序列化规则计算。保留已移除条目的历史归属。输出的 revisionDigest 与 auditDigest 只覆盖已核的语义字段，不替代原始数据摘要。空回执或提交不明时保留 UNKNOWN，不重派写入。

监测字段、报警和独立 15+30 分钟要求见 [Phase 1 容量验收](CAPACITY.zh.md)。本地执行 `node --test tests/phase1-private-workspace.test.mjs tests/phase1-monitoring.test.mjs`。没有运行授权时不得连接任何实例。
