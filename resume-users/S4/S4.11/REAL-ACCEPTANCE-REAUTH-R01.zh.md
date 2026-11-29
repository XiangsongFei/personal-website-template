# S4.11 重新授权后的真实隔离复验

`s411-publication-reauth-r01` 的终态为 `LOCAL_PASS_CLEANED`。本次授权使用一次真实运行。原 `s411-publication-acceptance-r01` 的 `UNKNOWN`、安全退场及证据摘要继续保留，原批次的备用 r02 未启动。

本机隔离发布、撤回及最小匿名投影达到以下状态。

- `S4_11_LOCAL_PUBLICATION_ACCEPTANCE_PASS`
- `S4_11_DELEGATED_USER_ACCEPTANCE_PASS`
- `S4_11_READY_FOR_GITHUB_DELIVERY`

## 真实证据

| 范围 | 结果与独立核验 |
| --- | --- |
| 十栏目快照与浏览器 | PASS。Alice 的首次快照十项修订均为 1，更新快照仅简介升至 2。PostgreSQL 独立回读核对双语内容、记录 UUID、排序和项目方法。Chrome 完成当前草稿、已保存草稿、发布预审、发布、原键恢复、更新、撤回、历史快照重发及切换账号。原生 Safari 完成 Bob 的发布、更新、撤回与历史版本流程。 |
| 并发、CAS、回滚及原键 | PASS。两组并发各观察到两个 PostgreSQL 等待者。同键只产生一个快照、一条持久回执、一条审计事件和一条 Outbox 事件。丢失响应后，原 Session 通过原键回执核对，独立 PostgreSQL 验证与持久结果一致。同键换请求体及并发旧修订均为 409。撤回回滚后核对指针、快照、回执、审计及 Outbox 均无变化。 |
| 快照与匿名投影 | PASS。Alice 的发布修订为 1、2、3、4，重发复用第一份不可变快照。原有六条受保护文件引用元数据保留。Alice 撤回后，即使携带旧缓存校验头仍为 404，同一公开门下 Bob 仍可读。真实 HTTPS 仅返回中英文姓名与简介。 |
| Outbox | PASS。两次实际投递均到独立的本机 mTLS 接收器。Alice 的撤回事件收到回执并记为 `delivered`。Bob 的重发事件在接收端持久记录后刻意中断应答，保持终态 `unknown` 且未重发。独立 SQL 核对了旧事件 `superseded` 和有限重试后的 `failed`。核对覆盖错误 token、失效 lease 及终态重复消费拒绝。 |
| 撤权矩阵 | PASS。匿名 Owner 请求、错绑工作区、跨站原键和普通角色直读均拒绝。历史资格撤销后，独立发布及文本授权继续生效。专项资格过期、基础 Grant 撤销、Session 过期分别取证。Chrome 显示资格失效，退出并切换账号后按新身份加载。校验复用连接与急停，并对拒绝后的状态独立对账。 |

十栏目首发和更新快照的材料 SHA-256 分别为 `93acd199447637a5e16b725b49da019f65b22596d49b20760a556bd84ce84a7c` 和 `55ed7fa2b9a6b6f6572a6be4a9baef2166f942bc1606c22fb6a298a66feebb49`。

Outbox 撤回确认与计划内丢失应答事件的接收端正文 SHA-256 分别为 `7b5a16fd87687d8369925005f933d462fd3bbaedd23778d3185b037d34db2740` 和 `6f95f8a1ebc725616694c03ecf8d400734772952ea1f8f5ba615c3fb36866574`。原 r01 的发布 `UNKNOWN` 是另一笔历史操作。

同快照新键无变化及重复撤回的既有真实证据沿用 S3.6。此次单独补验了十栏目快照事务的双请求并发、原键恢复和撤回事务回滚。[S3.6 真实发布边界报告](../../../example-cv-users/docs/s3/S3.6-HOSTED-PUBLICATION-BOUNDARIES-2026-11-21.zh.md)

## 预算及退场

| 计数 | 实际 / 上限 |
| --- | ---: |
| 总 HTTP | 664 / 920 |
| 浏览器相关 HTTP | 447 / 480 |
| 匿名请求 | 21 / 48 |
| 原键 HTTP | 10 / 32 |
| 独立 SQL | 62 / 128 |
| 用户发布入口 / 原生发布入口 | 11 / 12，12 / 12 |
| 用户保存入口 / 原生保存入口 | 12 / 12，12 / 12 |
| 真实登录 | 2 / 6 |
| 基础 Grant / 专项资格 / 代次 | 2 / 4，4 / 8，1 / 1 |
| Outbox 函数 / 本机投递 | 19 / 30，2 / 2 |
| 云端新增费用 | US$0 |

独立连接确认业务、文本、发布、文件、历史、匿名公开及 Outbox 门均已关闭。活动 Grant、专项资格、代次、Session、刷新令牌、活跃域名、临时登录、RPC 调用授权及连接归零。本次 GoTrue、Worker、PostgreSQL、PostgREST、匿名入口及本机接收器的专用监听、socket 和临时资源均已退场。生产和 B07 未参与。GitHub、Cloudflare 写入均为 0。

## 证据绑定

- 授权基线 `f9df6373a8800899d98ad203cae56b2b25afb5ea`。运行提交 `d2e34c9777bd8bccc38c752d146179a9517ba895` 新增独立运行标识并核对历史清理回执。业务代码保持一致。
- 运行工件 SHA-256 为 `91c7fe893112c3a1284c59e9e4662ec0b3df679098d192924cba4a089ee9e802`。运行清单 SHA-256 为 `1cc6f03825ea3180814f460f67cf1e6f97814a9352d85fa32f8b2c536736d540`。
- 真实回执 SHA-256 为 `94a56ebeabafdc92754670c7f9f471fd2a276cdc4d84cb1ac4120f1f60199242`。原 r01 回执 SHA-256 仍为 `fb31d129e7320737f3747105a0deb55990e4a5a1798135b6f568bdec3d75e2ad`。
- 私有运行目录为 `example-cv-users/.runtime/s4-11/s411-publication-reauth-r01/`。独立持久状态保存在 `alice-first-orig-key.json`、`chrome-real.json`、`safari-real.json` 及 `outbox-independent.json`，本机接收回执和两款真实浏览器截图保存在同一目录。

Users 全量 301 项通过，覆盖账户、文本、预览、文件、历史及发布的自动化回归。S3 离线 988 项通过，4 项历史跳过。TypeScript、修改范围 ESLint、Build 均通过。独立 Codex CLI 本地审查以正式 main 为比较基线，结束码为 0，未报告可操作问题。审查日志保存在 `example-cv-users/.runtime/s4-11/reauth-final-review.log`。

完整公开字段投影、真实公开图片及 PDF、正式域名和边缘缓存传播、实际 HR 分享、整站恢复与生产业务继续独立准入。
