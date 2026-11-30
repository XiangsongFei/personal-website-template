# S4.11 本地验证

状态为 `S4_11_LOCAL_DEVELOPMENT_COMPLETE`。浏览器连接实际本机 Users Worker，数据库和身份响应由合成夹具提供。真实隔离环境启动、SQL 执行与生产写入均为 0。

| 验证 | 结果 |
| --- | --- |
| Users 自动化 | 295 PASS，包含 S2、S4.7、S4.8、S4.9、S4.10 回归，以及发布事务、Worker、历史 DTO 和公开读取用例。 |
| S3 离线 | 988 PASS、4 历史 SKIP。Python 原生运行时、SQL 源码和 ACL 检查通过。 |
| TypeScript、ESLint、Build | 通过。ESLint 覆盖本阶段修改文件。 |
| PG17 语法检查 | 143 条 SQL、24 段 PL/pgSQL 通过解析。数据库候选执行为 0。 |
| Chrome、Firefox、Playwright WebKit | 新构建示例 PASS。桌面中文、390px 英文、发布、更新、撤回、重新发布和草稿保留。 |
| Chrome 的 Owner 与历史联动 | 新构建合成 PASS。实际本地 Worker 和模拟 RPC 验证原键恢复、合成公开快照、撤回后网站状态、可信活动及关联版本。 |
| 原生 Safari 18.6 | 当前构建的示例和 Owner 合成流程 PASS。验证桌面中文、390px 英文、发布与撤回、原键恢复、网站状态、活动与关联历史版本。示例请求中发布 API 调用为 0。 |
| Edge | NOT_RUN，本机未安装 Microsoft Edge。 |
| 独立本地审查 | 上一提交的旧快照修订校验已按审查反馈修正。当前阶段独立 CLI 因账户模型不可用而中断，已单独复查代码差异、输入投影、授权与闭态。 |

## 过期拒绝

同一已启动的 Worker 使用同一组登录凭据，分别对发布资格与 Auth 会话推进模拟时钟。发布资格过期时，状态读取、撤回和原键查询抵达模拟 RPC 后返回 `403 BUSINESS_DENIED`。延长资格后，状态和原键查询恢复；会话独立过期时，三类请求均在 RPC 之前返回 `401 IDENTITY_REQUIRED`。两组拒绝响应均为 `no-store`。对照发布指针、快照、活动、Outbox 和回执，未发现拒绝引起的状态变化，也未发送自动刷新请求。

## 离线驱动及预算

回放覆盖 19 个场景，包括两站独立发布，回执丢失及原键确认，重复提交，无变化操作，失败回滚，双 CAS 竞争，实际本地 Worker 的文本保存和文件读取联动，撤回后条件缓存请求，显式旧快照，改动记录、历史及待处理 Outbox，以及紧急关闭和旧会话拒绝。165 次 HTTP 包含浏览器以外的 Worker、模拟 Auth 和 RPC，另有 4 次两层原键调用、5 次内存状态观察、12 次用户发布入口、11 次原生模拟入口、2 次两层文本保存和 12 次匿名读取。真实写入、SQL 与对外投递均为 0。

Chrome 候选浏览器流程单独统计 106 次 Worker 入口和 54 次下游 HTTP，包含静态资源。原生 Safari 候选流程为 48 次 Worker 入口和 54 次下游 HTTP。下一轮预算保留较高的实测路径及机动余量，所有建议额度仍待单独批准。

## 证据与 SQL 摘要

证据保存在 `example-cv-users/.runtime/s4-11/`。 `linked/` 和 `linked-final/` 保存通用浏览器回归、历史联动截图及离线回放，`expiry-final/chrome-candidate/` 保存本次过期测试提交后的 Chrome 复验。 `safari-verified/candidate/` 和 `safari-verified/demo/` 保存原生 Safari 最终截图和通过回执，`safari-recovery/` 保留 Native Safari 会话冲突的原始错误及会话过期测试日志。最终测试的专用驱动、Worker 监听和临时测试目录均已清理。

| SQL | SHA-256 |
| --- | --- |
| S4.10 读取候选，含 S4.11 可选历史来源 | `358885b978995bb818b970255e9e6f78a9d00b2547f7b9013a177d2faba48ac6` |
| S4.11 01 基础与资格 | `6253da02c01791f80e5287671d71a330eec13f77558ac54a007fa55e5a366a51` |
| S4.11 02 发布事务 | `46c3005d44e6c557495629fa8a329c6396afad48739a20cb9d1744c21713c606` |
| S4.11 03 公开投影 | `5b8189d07ae4213d81416e8f09f4706f7627ca07a88fee7a728ef48f7d662451` |
| S4.11 04 历史投影 | `1ee80102b755147ecbe4f2bb7ae833d0bdfc7900e44f4e5c7b81f1fdd919df99` |

生产只读回执 `baseline/post-promote.json` 保留 Version 27 的路由状态和工件摘要。最新 Cloudflare API 回读为 Version 27 100%，GitHub main 为 `c10cb169f6d9f5bbcdfb4030c19c16f2887e0984`。GitHub 和 Cloudflare 写入均为 0。
