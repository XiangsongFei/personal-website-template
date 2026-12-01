# J1-A 本机真实空态闭态验收

**结论为 `J1_A_CLOSED_NATIVE_ACCEPTANCE_PASS`。** 唯一批准的运行 `j1-a-411b44ca619df16a` 于北京时间 2026-12-01 19:22:32 启动，控制进程退出码为 0，原始回执为 `A_CLOSED_REAL_PASS_CLEANED`。监督进程测得耗时 4.593 秒。九项探针全部符合预期，独立退场通过。

## 冻结基线和安装

| 对象 | 本次实跑绑定 |
| --- | --- |
| 分支及执行 HEAD | `codex/s3-s4-joint-acceptance`，`dc69f782562a7c4fde1264688a645f31cf58e725` |
| 审批回执 SHA-256 | `d6e6c47626dbcb19fa57cc716c689b38a61b856720aeb32c416e61ff5f2eb0c2` |
| 候选绑定 SHA-256 | `19000c671451ab1df5eba7cf74be19b1eb7f4ef4a366a1a75d06c2e557472818` |
| Worker 工件 SHA-256 | `37da05827d67daac456b4b266e807de39e32ffb42f5542db4f5fdb503ab714ea`，363 文件 |
| 原生版本 | PostgreSQL 17.12、PostgREST 16.6、GoTrue 2.198.0、Node 24.22.1、workerd 1.20261023.1 |
| 脱敏回执 SHA-256 | `6af27ceabde8a9b6a0306cd48f541a41748524bcaad293fa4ce06c4f268c350b` |

启动前重新生成绑定并逐字节对比，核对 Git 工作树、工具版本、冻结 SQL、M7 派生和构建文件。唯一隔离目标通过 Unix socket、数据库指纹及回环绑定确认。原生 Auth 基础、M1–M7（含已审 17.12 M7 派生）、空态本机身份绑定、S3.6 Text 01 私有冻结副本及 S4.7 01–03 安装完成。最后成功安装 03-introduction-receipt.sql。完整 SQL 摘要见 [J1-A 候选合同](README.zh.md)。历史 SQL 和 Registered Proof ADR 保留。

## 真实探针及目录证据

| 探针 | 实测 |
| --- | --- |
| Worker 匿名读取 | 401 / `IDENTITY_REQUIRED` |
| 合成身份 A 经 Users Worker 读取 | 503 / `PT503`（原生 RPC）；Worker 响应 `NOT_CONFIGURED` |
| 合成身份 B 经 Users Worker 读取 | 503 / `PT503`（原生 RPC）；Worker 响应 `NOT_CONFIGURED` |
| 原生 Introduction 读取 | 503 / `PT503` |
| 原生 Profile 读取 | 503 / `PT503` |
| 原生履历原键读取 | 503 / `PT503` |
| 原生 Introduction 回执原键读取 | 503 / `PT503` |
| PostgREST 无令牌负控 | 401 / `PGRST302` |
| PostgREST 错误 schema profile 负控 | 406 / `PGRST106` |

GoTrue 的就绪、健康及本轮 JWKS 检查通过。两个一次性合成账号均经实际 Worker 密码登录，独立数据库观察确认 2 个合成用户、2 个 Session 和 2 条有效刷新令牌，且两个 UID/SID 对均匹配。实际 Users Worker 对两人分别发出经过 Auth 验证的私有 binding 调用，匹配到 PostgREST Unix socket 上的原生 `get_my_site` 拒绝。探针还核对了私有响应缓存边界。闭态和无业务资格同时成立，拒绝由冻结业务门首先返回；本轮没有运行单独的 Grant 条件归因实验。

安装后、临时读取窗口、探针后和独立终态四次目录读回均通过。证据包括 RLS 启用和强制状态、业务门和硬 CHECK、业务表空态、角色和服务登录状态、五个限定读取签名、可执行权限集合及无公共文本执行权。原生调用命中预期函数并返回数据库闭门错误，错误 schema profile 另行拒绝，覆盖 PostgREST 的限定 schema cache 和函数签名。

## 请求预算

| 计量 | 实际 / 上限 |
| --- | ---: |
| 总 HTTP 合同计数 | 33 / 90 |
| 启动 | 3 / 12 |
| 身份操作 | 9 / 18 |
| 闭态探针 | 15 / 48 |
| 独立退场 | 6 / 12 |
| 正常 Auth | 12 / 28 |
| 退场 Auth | 4 / 4 |
| 原生 RPC | 8 / 24 |
| 原键只读 | 2 / 2 |
| 正常独立 SQL | 6 / 16 |
| 退场独立 SQL | 3 / 8 |

计数包含冻结合同定义的内部 binding 和实际下游请求。主运行 1，备用 0，自动重试 0，费用 US$0。闭态探针未占用退场额度。

## 独立退场与磁盘

退出双方 Worker 会话并按真实身份集合精确删除两个合成账号。最终独立 SQL 观察中，合成用户、Session、有效刷新令牌、刷新令牌总行、TCP 数据库客户端、临时基础登录及其他客户端均为 0。最终目录确认许可过的 RPC 执行权和临时服务登录权已撤销，业务门、硬 CHECK、业务空态均保持；没有观察到未授权持久副作用。退出门限检查确认监听和 socket 已退场，专用数据目录移除。运行后从系统侧复查，专用路径不存在，控制进程已退出，进程列表未发现该目标路径。

监测启动时可用 27.055 GiB，最低采样 26.938 GiB，结束时可用 28.635 GiB。专用目标目录采样峰值为 42.031 MiB（23 个样本，包含可观测的数据库和原生服务文件）。8 GiB 启动阈值与 6 GiB 停止阈值均未触及。未恢复或改动历史归档，重复镜像仍待独立审批。

## 结果与交接

- **PASS**　冻结绑定、真实安装、权限目录和 schema cache、Auth 身份与 Worker/PostgREST 联动、九项探针、独立退场。
- **FAIL / STOP / UNKNOWN**　本次批准范围内无此类结果。
- **NOT_RUN**　建站、履历保存、Grant、专项资格、文件、Storage、发布、分享、AI、独立 Grant 条件归因、生产操作及 J2/J3 实跑。
- 运行后离线复验覆盖 110 项 Node 测试（含 7 项 J1-A 预演）及 94 项 SQL 静态和合同测试。验收回执与磁盘观测保存在既定 Git 忽略的本机证据目录。
- 允许以本次回执作为下一批 J1/J2 准入材料。后续真实执行仍需单独批准。整体 `S3_S4_JOINT_BASELINE_READY` 与生产业务 PASS 暂不授予，J3-BUG-001、Hosted Gate 2 和 FORMAL_DOWNLOAD_BLOCKED 维持原状态。
