# J1-B 身份、建站与基础业务资格

J1-A 已以运行 `j1-a-411b44ca619df16a` 完成九项真实本机闭态探针和独立退场。运行绑定源码为 `dc69f782562a7c4fde1264688a645f31cf58e725`，验收报告提交为 `fa26783`。本轮使用隔离的 J1-B 回路，Version 38 保持正式基线。[J1-A 真实验收报告](REAL-ACCEPTANCE.zh.md)

## 拟运行矩阵

| 要求 | 原生探针和对照 | 当前证据 |
| --- | --- | --- |
| 1. Auth、已验证邮箱 | 本地 GoTrue 2.198.0 创建两名 `.invalid` 用户，四次真实密码登录，验签并以 `/user` 交叉确认身份和邮箱 | 离线流程通过，真实未执行 |
| 2. 当前和旧 Session | Alice 的当前和旧 Session 先都持有合法 Grant，撤除旧 Session 后逐一回读，验证当前 Session 的正向对照 | 离线流程通过，真实未执行 |
| 3. Registered Proof | 使用进程内临时 HMAC，通过现有 R3 校验器，单独以注册角色走 PostgreSQL UDS，最后提交原用户 JWT 的 PostgREST RPC | 离线流程通过，真实未执行 |
| 4. Alice 和 Bob 各自建站 | 两身份各派发一个预留键，验证两份真实建站回执和各自归属 | 离线流程通过，真实未执行 |
| 5. 一账号一站和 Owner mirror | Alice 的第二键被拒，并以独立目录验证两站两镜像和 revision 0 | 离线流程通过，真实未执行 |
| 6. Grant 可签发并实际使用 | 四个 Session 签发不同 Grant，Alice 正向查询以同一 Session 对照无 Grant 探针 | 离线流程通过，真实未执行 |
| 7. 开门无 Grant | 只读连接确认门开、会话有效、用户有资格且 Grant 缺席，以原 JWT 查询应为 HTTP 403 / SQLSTATE 42501 | 离线流程通过，真实未执行 |
| 8. Grant 有效但 Owner 错绑 | 两身份分别使用各自原 JWT 和有效 Grant，查询对方 site ID，应为 HTTP 403 / SQLSTATE 42501 | 离线流程通过，真实未执行 |
| 9. 本站正向 | 同一卡口分别验证 `get_my_site` 和 `read_introduction` 实际返回所属站点 | 离线流程通过，真实未执行 |
| 10. 跨租户、匿名和错绑身份 | 双向租户负控、私有入口无 JWT、错误签名 JWT。独立读回用户、会话和范围 | 离线流程通过，真实未执行 |
| 11. Grant 撤销和会话过期 | 有效 JWT 分别置旧 Session 已退出、Bob 独立 Session 的数据库期限已过以及 Alice 正式撤销 Grant。每分支维持其他资格条件，并保留有效的对照请求 | 离线流程通过，真实未执行 |
| 12. 普通角色直接访问 | `anon`、`authenticated`、`authenticator`、`service_role` 以各自数据库会话身份直接访问 RPC 和底表，应为 42501 | 离线流程通过，真实未执行 |
| 13. 连接复用 | 单连接池，独立连接捕获撤销前后请求的 PID、启动时间及会话状态变化 | 离线流程通过，真实未执行 |
| 14. 急停和独立终态 | 关闭门和私有 RPC，恢复物理 CHECK，撤销代次及 Grant，清理会话并观察角色、会话、连接和监听 | 离线故障演练通过，真实未执行 |
| 15. 原键幂等和原子对账 | 预设同键同载荷对照、换载荷冲突、同租户第二键冲突、对方不可见。失联时先退场，再用独立只读连接对精确键及摘要对账 | 离线丢回执演练通过，真实未执行 |

沿用 S3.3 已接受的身份、角色、RLS、原子写入及并发证据。沿用 S3.4 的 P00/P01/P14R/P16 和授权矩阵既有 PASS。原 P04/P10 UNKNOWN、旧 P14 独立观察 NOT VERIFIED 与 P15 预期传输 UNKNOWN 原样保留。新运行只补当前联合候选改动的边界。[S3.3 验收](../../../example-cv-users/docs/s3/S3.3-FINAL-ACCEPTANCE.md) · [S3.4 交付](../../../example-cv-users/docs/s3/S3.4-DELIVERY.md) · [R3 Trust Boundary](../../../example-cv-users/docs/s3/R3-TRUST-BOUNDARY-ADR.md)

## 独立审批候选

`example-cv-users/scripts/j1-b/run.mjs --inspect <J1 私有 inputs.json>` 在干净 HEAD 校验并输出候选绑定、摘要和三个建议原键。实际批准须绑定最终 HEAD、输出摘要、选定的三个原键、运行 ID 和单次窗口。配置和批准文件置于本机私有 J1 目录。批准字段含 `authorization`、`scope`、`bindingSHA`、`run`、`expiresAt`、`keys`，授权文本取 `APPROVED_TO_START_ONE_LOCAL_REAL_J1_B`。scope 为 `J1-B-IDENTITY-SITE-GRANT`。运行 ID 取新的 `j1-b-<16 hex>`。执行入口另要求原始批准文件的 SHA-256。本轮尚无批准回执。

- 运行边界为 PostgreSQL 17.12 专用 UDS、GoTrue 2.198.0 仅回环、PostgREST 16.6 专用 UDS。绑定现有实际 Worker 工件，J1-B 闭环通过真实 Auth 和私有 RPC 运行。合成账号限两名，Session 四个，站点两个，单代次、四次签发、一次正式撤销。允许精确的 fixture 状态、注册票据、站点及退场数据写入。文本保存、Storage、发布、分享和 AI 均为零。
- 正常段的独立上限为启动 HTTP 9、Auth HTTP 18、RPC HTTP 36、SQL 42、Grant 5 和原键只读 4。Grant 和原键计数同时纳入相应 transport。离线最大预演使用 9、16、32、36、5、4。清理另预留 Auth 8、SQL 12、原键 3，离线预演使用 4、6、3。HTTP 总上限 71，费用 US$0。
- 主运行窗口 15 分钟，独立退场窗口 10 分钟。次数一，自动重派零。授权或保护边界偏离即 STOP。写入回执未知时保留精确原键、已生成的目标信息和独立读回，将不确定状态留在回执并停下。若急停未能独立验证，关闭可确认的进程与监听，保留靶目录。
- 授权范围仅包括 J1-B。J2 采用自己的绑定、范围、回执、计数与清理预算。
