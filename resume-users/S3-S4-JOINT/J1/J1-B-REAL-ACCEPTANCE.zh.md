# J1-B 原生身份、建站与基础资格验收

**J1_B_IDENTITY_SITE_GRANT_NATIVE_ACCEPTANCE_PASS**。2026-12-01 21:32:25（上海时间）启动唯一一次获批运行 `j1-b-b18f1057473c00b8`。控制器退出码 0，原始结论 `B_NATIVE_PASS_CLEANED`。九个控制器步骤覆盖全部 15 项批准断言，五组退场检查均通过。

## 冻结绑定和实际链路

| 证据 | 值 |
| --- | --- |
| 冻结 HEAD | `cfd4df7de86a3fa24c7b13809980e954b9d5abc1` |
| Scope | `J1-B-IDENTITY-SITE-GRANT` |
| 候选绑定 SHA-256 | `0ecaf1764e1a07693d61eee3e94d91fb14994ef55f4dfe916e472887ca3dd510` |
| Worker 工件 SHA-256 | `703e84b57d72270a6019aaf3f45f9bbea6a01982d2958ea275b4695514fd7beb`，363 文件 |
| 独立批准文件 SHA-256 | `8676d6c78c65757b2881d631d8203fe283aef004aab5f5f907ddc502b1321582` |
| 非执行复核 SHA-256 | `6b354b0e18e18ed1559cf0ab2647c83da2297830c30effd051f5d1b6a79182a5` |
| 原生回执 SHA-256 | `6f26328529716774bc4d6e62c430a5c990e8be084ac15ab793d3c42a8becf486` |
| 外部观察 SHA-256 | `b6bb42b9e29e280fbc1418baeac13ed41613e11d2054dde2cad3ee21560e346d` |

原工作树 `dbdae02` 相对冻结源码只更新三份 J2 文档。由于执行器校验精确 HEAD 和 SQL 绝对路径，独立冻结检出临时占用原批准路径。原工作树和分支完整保留并已恢复原位置。原生执行前，`--inspect` 重新验证完整冻结绑定。独立批准文件采用原候选的三个原键，有效期 30 分钟。原冻结候选、J2-A 回执与时间线及私有 SQL 摘要复查一致。

PostgreSQL 17.12 使用专用 Unix socket。GoTrue 2.198.0 仅回环监听。PostgREST 16.6 使用专用 Unix socket 和单连接池。实际执行原生 Auth 迁移、M1–M7 的固定 PG17.12 安装和本机 Auth bridge。业务探针经真实 GoTrue、既有 R3 验证器、注册角色 UDS 及 PostgREST。Worker 工件参与冻结校验，实际 Worker 业务请求和浏览器记为 `NOT_RUN`。Text 01 与 S4.7 输入只做预检摘要核验。

## 15 项实际结果

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 1. Auth 与邮箱确认 | PASS | GoTrue 回环创建两个 `.invalid` 夹具身份。四次密码登录的 ES256 JWT 通过身份、issuer 与 Session 校验，真实 `/user` 回读确认邮箱状态。 |
| 2. 当前与旧 Session | PASS | Alice 两个 Session 先各自获得 Grant 并能读取本站。真实退出旧 Session 后，旧 JWT 被拒，当前 Session 仍能读取。 |
| 3. Registered Proof | PASS | R3 校验、独立注册角色 PostgreSQL UDS、原用户 JWT 的 PostgREST RPC 均实际执行。 |
| 4. 两个站点 | PASS | Alice 和 Bob 分别以冻结原键创建不同站点，各取得持久回执。 |
| 5. 一账号一站、Owner mirror 与 revision 0 | PASS | 独立数据库确认恰好两站、两个正确归属的有效 Owner mirror 及各自 revision 0。Alice 第二键返回 HTTP 409 / PT409。 |
| 6. Grant 签发和使用 | PASS | 四个 Session 获得四个不同 Grant。同一 Alice Session 签发后成功访问并持资格建站。 |
| 7. 门开但无 Grant | PASS | 独立确认门开、身份有效、用户有资格、Grant 缺席。原 JWT 返回 HTTP 403 / 42501，签发后同入口返回 200。 |
| 8. 有 Grant 但 Owner 错绑 | PASS | 独立确认双方都持合法 Grant，双向查询对方 site ID 返回 HTTP 403 / 42501。 |
| 9. 本站读取 | PASS | 两个 Owner 均通过 `get_my_site` 和 `read_introduction` 读取各自站点。 |
| 10. 跨租户、匿名及错签身份 | PASS | 双向跨站拒绝，Bob 查询 Alice 建站键为 `not_observed`。无 JWT 为 HTTP 401 / PGRST302，错签 JWT 为 HTTP 401。 |
| 11. 撤 Grant、退出、数据库期限失效 | PASS | 撤销后门开、身份仍有效、Grant 缺席，读取返回 HTTP 403 / 42501，Bob 正向对照成功。旧 Session 经 GoTrue 退出。Bob 过期用例为隔离库预置 `not_after` 已过期，撤销与过期分别有独立条件观察。自然等待过期为 `NOT_RUN`。 |
| 12. 普通角色直达 RPC 或底表 | PASS | `anon`、`authenticated`、`authenticator`、`service_role` 各以数据库会话身份直达 RPC 和底表均为 SQLSTATE 42501。 |
| 13. 复用连接重新判断资格 | PASS | 独立连接观察 PID、后端启动时间和请求状态变化，同一个 PostgREST 后端在撤销前成功、撤销后拒绝。 |
| 14. 急停及独立终态 | PASS | `authority`、`sessions`、`reconciliation`、`observed`、`resources` 均为 true。外部观察确认三个服务进程退出。 |
| 15. 幂等、冲突和原子对账 | PASS | 同键同载荷返回原回执。换载荷的原键查询和第二建站键返回 HTTP 409 / PT409。独立核对两份回执、两个 revision 0、两条审计、四项 locale、两个域名和两条发布基线。退场逐键核对摘要及相关行，两键 PERSISTED、冲突键 NOT_OBSERVED。 |

回执保留步骤断言和三键结算。各站点和 Grant 的 UUID、HTTP 响应全文未单列到最终投影。拒绝归因来自实际程序通过的独立条件观察、HTTP/SQLSTATE 断言和正向对照。

## 预算与独立退场

| 计量 | 实际 | 上限 |
| --- | ---: | ---: |
| HTTP 总计 | 53 | 71 |
| 正常就绪 / Auth / RPC HTTP | 3 / 16 / 32 | 9 / 18 / 36 |
| 正常独立 SQL | 36 | 42 |
| 正常 Grant 操作 / 原键只读 | 5 / 4 | 5 / 4 |
| 退场 Auth HTTP / 独立 SQL / 原键只读 | 2 / 7 / 3 | 8 / 12 / 3 |
| Auth 账号 / Session / 站点 / 代次 | 2 / 4 / 2 / 1 | 2 / 4 / 2 / 1 |
| 主运行 / 备用 / 自动重派 | 1 / 0 / 0 | 1 / 0 / 0 |

Grant 为四发一撤。Grant 和原键按冻结计数规则计入各自 HTTP 或 SQL 传输。主窗口 15 分钟，独立退场窗口 10 分钟。云资源和费用、文本保存、Storage、历史恢复、发布、Outbox、分享及 AI 调用均为 0。

急停关闭业务门及 proof verifier，恢复经过验证的物理 CHECK，撤销代次、Grant、临时登录与私有 RPC 权限。独立连接确认 Session、刷新令牌和其他业务客户端连接为零，完成全部原键结算。控制器确认 Auth 回环端口和数据库／RPC socket 关闭。外层观察核对 PostgreSQL、GoTrue、PostgREST 样本 PID 均退出，专用目录消失，原分支工作树恢复原位置。

外部观察从控制器启动至结束为 3.672 秒。工作区和临时目录启动时各可用 39.004 GiB，13 次采样最低 38.811 GiB，目标目录实测峰值 41.77 MiB，结束为 38.836 GiB。8 GiB 启动和 6 GiB 运行门槛均未触及。

**FAIL / STOP / UNKNOWN 均为 0**，终态 `writeInFlight=null`。J2-B、J2-C1、J2-C2、J3 和前述 Worker、浏览器及自然过期均为 `NOT_RUN`。历史 UNKNOWN 和 NOT VERIFIED 保留原结果。

私有证据保存在 Git 忽略的 `example-cv-users/.runtime/s3-s4-joint/J1/`。生产只读回查显示 Version 38 仍为 100%，Deployment `68bdf455-3097-45aa-8c13-8fbeac272e83`。GitHub、Cloudflare 写入为 0。B07、旧 CMS、Public、Docker/UTM 与历史归档保持原样。J3-BUG-001 仍为 P1 / BLOCKED、Hosted Gate 2 为 NO-GO，`FORMAL_DOWNLOAD_BLOCKED` 保留。

[J2-B 和 J2-C1 下一轮审批候选及差异检查](../J2/NEXT-APPROVAL.zh.md)
