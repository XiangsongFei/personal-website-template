# J2 统一 SQL、前向升级与恢复准备

Version 38 保持正式基线。J2-A 已完成首次真实本机联合闭态安装与独立退场。J2-B 前向升级和 J2-C1 基础隔离恢复已通过。J2-C2 真实业务恢复仍为 `NOT_RUN`。Hosted Gate 2 保持 `HOSTED_GATE_2_NO_GO`，正式下载保持 `FORMAL_DOWNLOAD_BLOCKED`。J3-BUG-001 保持 P1 / BLOCKED。[J2-A 真实验收与逐项回执](REAL-ACCEPTANCE.zh.md) · [J2-B 真实验收](J2-B-REAL-ACCEPTANCE.zh.md) · [J2-C1 真实验收](J2-C1-REAL-ACCEPTANCE.zh.md) · [首批归档审批清单](ARCHIVE-CLEANUP-APPROVAL-01.zh.md)

## A 的安装顺序

执行清单由 `example-cv-users/scripts/j2/install-plan.mjs` 输出。每条记录包含原始相对路径、SHA-256、安装角色、数据库名、会话设置和前置项。29 份 SQL 的计划摘要是 `232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5`。J2 绑定还记录原始 M7、PG17.12 单一替换派生、GoTrue/PostgreSQL 工具、Stock Storage 全量安装输入、Worker 工件与最终 Git HEAD。Text 01 和 Outbox 02 来自 S3.7 冻结证据，以私有按字节副本提供。Outbox 02 摘要为 `c6747937f2ea3624b246eea3d004b8f4142f02d52861e9e8a4476aecb38a2d88`，历史文件头保留 NOT EXECUTED / NOT PG-COMPILED。

| 文件 | 前置及闭态对象和访问变化 |
| --- | --- |
| M1 | GoTrue 基础及迁移角色。建立私有 schema、角色和身份权限基线 |
| M2 | M1。Site、Owner mirror、locale、旧草稿、审计及约束，强制 RLS |
| M3 | M2。旧基础 Grant、代次及业务闭态，实验函数后续由 M5 替换 |
| M4 | M3。建站、原键读取和基础读 RPC，私有服务规则随 M7 收口 |
| M5 | M4。Registered Proof、注册票据和一次消费，替换 Grant 校验 |
| M6 | M5。闭态服务角色和假定项目合同，登录权保持关闭 |
| M7 | M6。固定 PG17.12 派生，服务登录身份与票据注册角色绑定。原 M7 保留 |
| Text 01 | M7 及空态本机 Auth issuer/project 绑定。文本、摘要映射、发布基座及 Outbox 结构，写入、公开读和 Outbox 门均关闭 |
| Outbox 02 | Text 01。后台 worker 角色、租约和对账函数，角色保持 NOLOGIN，门关闭，无法向外发送 |
| S4.7 01 | Text 01。闭态隔离的履历分区版本和收据，强制 RLS |
| S4.7 02 | 01。可重复记录和稳定 ID，普通业务写入关闭 |
| S4.7 03 | 02。Introduction 原键回执和读取。随后撤除基础临时 API/历史匿名读授权 |
| S4.9 01 | 基础闭态完成。文件、绑定、封存和文件引用的私有目录 |
| S4.9 02 | 01。原生运行、许可、命令与租约；存活会话检查 |
| S4.9 03 | 02 与 stock Storage 空目录。仅角色、租约和 RLS 到位时准入，安装时无许可或对象 |
| S4.9 04 | 03。原生 Owner/运行绑定及狭义文件 RPC，默认不开放普通业务执行 |
| S4.9 05 | 04。验证与封存凭证，验证登录关闭 |
| S4.9 06 | 05。Owner ready/read/reference 及精确租约，不授予普通角色底表权限 |
| S4.9 07 | 06。Grant 引导的 scope 与 context 结构，scope 空、引导阶段未启用 |
| S4.9 08 | 07。私有文本、目录及内容上下文桥，保持闭态 |
| S4.10 | S4.9。独立历史读取资格及闭态投影，Owner RPC 不开放 |
| S4.11 01 | S4.10。发布基座与独立资格，发布门关闭 |
| S4.11 02 | 01。快照文本、双向约束、原子发布、Outbox；发布保持闭态 |
| S4.11 03 | 02。公开快照投影；沿用历史匿名读取收口 |
| S4.11 04 | 03。替换历史发布事件与详情投影 |
| SHARE 01 | S4.11 和历史。PDF 分享资格、操作回执与读取租约，Owner 与 Reader 双门关闭 |
| SHARE 02 | SHARE 01 与原生 Storage。窄读取准入函数与 RLS 策略 |
| SHARE 03 | SHARE 02。历史分享事件及隔离投影 |
| S4.12 | SHARE 和联合闭态。AI 准入、固定额度与账本，业务写入及供应商调用关闭 |

基础至 S4.7 用原生非 superuser `postgres` 安装。之后使用靶内 `supabase_admin`，通过 `template1` 对同一数据库进行三次无其他会话的改名，依次为 `postgres → ecv_s49_r02 → ecv_s411_local → ecv_s49_r02`。每次读取验证运行 ID、Unix socket、控制系统及数据库 OID 的组合指纹。每个候选保持其原始数据库名和会话设置校验。Stock Storage 1.98.0 用专用低权限角色在 S4.9 03 前迁移其空 schema。它只在回环提供有界就绪探针，完成后先停进程再安装应用策略。J2-A 启动 PostgreSQL、短时 Stock Storage 和 GoTrue 迁移命令。Worker 工件随审批绑定，J2-A 由目录与关闭观察取证。

历史 Hosted 适配、临时引导开闸、供应商归因及生产候选另行审批。此安装只验证原生闭态联合兼容性。S4.9 之后的表、角色、函数、策略和关闭状态在安装完成后的独立只读观察校验。源文件各自的事务和版本门继续有效。

## B 的前向升级

`scripts/j2/legacy.mjs` 在专用合成旧数据目标上以闭态装载两套原 S3 revision 0 fixture。它固定站点、Owner mirror、双语记录 ID、原操作和摘要，并使用 PostgreSQL 原有的 `jsonb::text` 字节和 SHA-256 算法。在 M7 闭态下插入两站，S4.9 01 后以原初文件 schema 装载同 asset ID、不同站点的两组版本限定文件引用及审计。继续安装后保存两次独立读回结果，比对原账户、域名、locale、section、发布状态、完整建站回执、文件元数据、两项文件操作、审计和旧摘要编码。该文件夹具为 SQL 引用兼容性，实际 Storage 文件字节由 C2 覆盖。旧 M1–M7 和其日志保持冻结。B 已获得 `J2_B_LEGACY_FORWARD_NATIVE_ACCEPTANCE_PASS`。[真实前向升级报告](J2-B-REAL-ACCEPTANCE.zh.md)

失败时保留旧靶只读快照和精确摘要，停止推进并保留未确认回执。恢复从批准的旧资料或导出的备份建立新的专用靶。历史候选跨阶段拥有不同的安装入口，正式的增量迁移应由 B 的实测兼容性决定。

## C 的隔离恢复

`scripts/j2/native-recovery.mjs` 先以 B 合成数据建立源靶，使用固定的 PostgreSQL 17.12 `pg_dump` 生成私有 custom-format 备份。独立关停源靶后，另建 A 空靶并检查其系统和数据库 OID 指纹不同；将校验后副本交给同版本 `pg_restore`，在同一事务内恢复并核对两站 revision 0、双语、Owner、历史文件引用、角色和闭态，保留终态及备份供核验。C1 同时限制备份 64 MiB，两个靶各独立使用安装、观测和退场预留，备份与恢复各一次。C1 已获得 `J2_C1_FOUNDATION_RECOVERY_NATIVE_ACCEPTANCE_PASS`。[真实基础恢复报告](J2-C1-REAL-ACCEPTANCE.zh.md)

`scripts/j2/recovery.mjs` 提供 foundation 和 joint 两种合成数据。C2 另检查文件和版本字节、同租户引用、发布基座、Outbox 未决状态、已撤销分享及 AI 账本。后续须在批准的统一一致点同时恢复数据库和文件，逐件核验字节摘要、版本、租户和关系。恢复观察期间暂停消费者，Outbox 与 AI 的 UNKNOWN 原样留待原操作对账，分享不恢复可用凭据。C2 合成合同已通过，真实文件、发布、分享和 AI 恢复在 J3–J7 各自达到业务准入后分项验证。

## 已执行的首批 J2-A 独立审批

`example-cv-users/scripts/j2/run.mjs --inspect <J2 私有 inputs.json>` 从干净 HEAD 非执行验证。配置包含 J1 私有目录下的 `text`、J2 私有目录下的 `outbox`、J1 沿用的 `tools` 及现有 Stock Storage 源目录的 `storageSource`。本批实际批准范围为 `J2-A-EMPTY-JOINT-CLOSED`，授权文本为 `APPROVED_TO_START_ONE_LOCAL_REAL_J2_A`，批准已随 `j2-a-1791653c75e2d24a` 消耗。[批准 HEAD、摘要及结果](REAL-ACCEPTANCE.zh.md)

- 一套 PG17.12 靶、3 次同库改名，按 29 条 SQL 安装，正常维护 SQL 16，正常观察 SQL 56，Stock Storage 只读健康 HTTP 60。Auth 账号、业务 RPC、文件对象写入、发布、AI 调用和云费用限额均为零。
- 主窗口 15 分钟，闭合观察窗口 10 分钟。独立预留维护 SQL 4 和只读 SQL 4。每个完成的 SQL 单独落私有 checkpoint；无安装回执标为 UNKNOWN，保存最后确认项和未决项。自动重派零。
- 收口时停止 Stock Storage、撤销临时登录、独立验证本机连接和监听终态。成功且独立验证通过时才清理本次靶。发生 STOP、UNKNOWN 或退场缺口时保留靶与回执。所有历史归档保持原样。

后续批次分别在私有配置中选择 `profile: "legacy"` 或 `profile: "recovery"` 后生成绑定。B 使用 `J2-B-LEGACY-FORWARD-CLOSED` / `APPROVED_TO_START_ONE_LOCAL_REAL_J2_B`；C1 使用 `J2-C1-FOUNDATION-RECOVERY-CLOSED` / `APPROVED_TO_START_ONE_LOCAL_REAL_J2_C1`。两批仍需各自批准。
