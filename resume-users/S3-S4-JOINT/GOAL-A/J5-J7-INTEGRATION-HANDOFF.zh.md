# J5–J7 剩余业务接线

截至 Goal A 的 J4 正式运行 `j4-bd4b2deab18c2a5e`，六个私有文件版本、源靶备份、独立恢复靶、新 Session／Grant、固定版本读和双靶退场已通过。该证据绑定源码 `23186d3fe5f94c56515775272b7c5b1a3fa7a2c5`，适用于下一阶段固定版本的对照用例。命名整站版本的数据库事务、匿名全字段投影和收费 Provider 各自仍为 `NOT_RUN`。

本接线准备基于独立分支已有提交 `dd2a8c21357db13e0a76047f664b34c3fa4d4fc1`。后续接线先核对批次 II 最终 main 与本分支差异，再重新绑定 SQL、Worker、测试工件和权限。现有界面及发布门禁按 [UI 兼容合同](../../S4/S4-UI-FINAL/UI-COMPATIBILITY.zh.md)执行。

## J5 数据库事务、Worker 与现有历史界面

1. 从 [整站版本原型](../../../example-cv-users/scripts/j5/version-transaction.mjs)的仓库接口开始，具体接入 PostgreSQL 的 `transaction`、`authorize`、`receipt` 和阶段写入。使用已闭态验证的[外观与项目方法配对候选](../../../example-cv-users/supabase/candidates/j5/20261202071330_j5_closed_draft_metadata.sql)。确定十栏、介绍、外观、配对及文件轴的锁与读取顺序，逐项与现有写入合同核对；并发正向和反向交错均须在实际 PostgreSQL 验证。
2. [现有历史处理器](../../../example-cv-users/lib/history/server.ts)只接收 GET 并限定 `s410_read_history`。命名版本详情、比较、创建和恢复分别明确资格及允许的 RPC；写入原键、审计和所有新草稿 revision 由同一个事务提交。原键查不到保留 UNKNOWN，恢复维持现有发布快照、指针和 Outbox。数据库先证明两用户隔离、不同原键的 CAS、撤权回滚及字节固定，再接 [现有历史工作区](../../../example-cv-users/app/_components/history-workspace.tsx)和恢复确认，保留原组件及布局。

## J6 已发布投影、撤回和独立 PDF 分享

1. 连接 [所有者发布处理器](../../../example-cv-users/lib/publication/server.ts)、[公开读取处理器](../../../example-cv-users/lib/publication/public-server.ts)及现有 [S4.11 闭态投影 SQL](../../../example-cv-users/supabase/candidates/s411/03-closed-publication-projection.sql)。匿名测试在隔离环境对照十栏双语原样本、隐藏字段、未保存草稿及固定文件版本。替换文件后，旧发布快照只读取原固定版本。回归拒绝旧指针、错误站点和撤回后的旧查询。
2. [既有 Outbox 执行路径](../../../example-cv-users/scripts/s411/outbox-flow.mjs)和 [J6 缓存合同](../../../example-cv-users/scripts/j6/public-cache-contract.mjs)用于核验发布撤回、同原键回执、迟到事件和另一站点隔离。保留独立的 [PDF 分享处理器](../../../example-cv-users/lib/pdf-share/server.ts)与现有分享界面。新增联合验收覆盖自定义失效、固定 PDF 版本、撤销与过期，以及浏览器全量响应检查；公开撤回及私人分享撤销分别取证。

## J7 现有建议入口与独立 Provider 资格

1. [AI Worker 处理器](../../../example-cv-users/lib/ai/server.ts)目前在本机隔离模式要求 `USERS_AI_MODE=mock` 及 `USERS_AI_ADMISSION`，已接入 `s412_ai_admission`。现有浏览器客户端通过 [AI 客户端](../../../example-cv-users/lib/ai/browser-client.ts)发送操作和原键。下一阶段先用 Mock 在两种浏览器操作既有采纳控件，面向真实隔离草稿验证用户明确接受后才改变目标字段，显式保存前不写入数据库。
2. 按 [Provider 候选生成器](../../../example-cv-users/scripts/j7/provider-candidate.mjs)冻结测试夹具、请求计数、权限和花费上限。实际 Provider 另行批准。原键可核对、站点及编辑 revision 校验、超时后的 UNKNOWN 及最终额度结算应在接入前通过隔离测试。J7 的正式 AI、J2-C2 完整恢复、生产发布和正式下载各自保留原门禁。

阶段顺序以数据库约束和闭态回读开始，再连接 Worker 和现有 UI，最后提交每阶段独立正式候选。J4、早期方案及原型回执分别保持原绑定。
