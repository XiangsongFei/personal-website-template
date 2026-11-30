# S4.11-SHARE 本地验收

基线为正式 main `740cfe872c6c8cebe173f9c9a76799a5d1c72cb2`。本轮范围为本地候选、合成浏览器和只读基线确认。生产 Version 31 仍为 100%，Deployment `44ff31ba-dd93-4ab4-a0ef-61139c0d6c5c`。正式登录页返回 200，匿名工作区返回 303 到登录，发布、Outbox、分享和接收页均为 404、`private, no-store`。GitHub Issue #84 保持 Open。

| 检查 | 结果 |
| --- | --- |
| Users 全量及 S2、S4.7–S4.11 回归 | 306 通过，包括候选 Worker 路由、候选原键、接收权限、撤销/暖连接、过期、内容校验和关闭路径。 |
| S3 离线 | 988 通过，4 个既有跳过。冻结迁移清单和现有 ACL 回归通过。 |
| TypeScript、变更范围 ESLint、Build | 通过。 |
| PostgreSQL 候选 | 嵌入式 PostgreSQL 17 合成夹具通过 SQL 01–03 的闭态、RLS、Owner、原键、同键迟到拒绝、配额满时原键结束、固定版本、撤销、文件引用 FK 和可信历史查询。锁定实际服务、原生读凭据及真实 Storage 尚待另行验收。 |
| Chrome 158、原生 Safari 18.6 | 合成 Owner 流程、复制、有效/过期/撤销、退出换号、接收页、PDF 翻页/阅读/缩放、浏览器下载路径及 390px 通过。Chrome 另覆盖刷新后查原键和目录刷新失败仍保留已确认链接。 |
| Firefox、Playwright WebKit | 合成接收页、PDF 下载字节及撤销后续请求通过。Edge 未安装，NOT_RUN。 |
| 独立本地审查 | 发现并修复同源接收页凭据传递、已确认链接在目录暂时失败时丢失、原键结束被错误配额阻拦。最后定向复审无待处理问题。 |

合成浏览器使用本地测试 Worker 和合成 Auth/Storage 响应。Chrome、Firefox、Playwright WebKit 通过浏览器下载事件核对字节。Safari 验证附件创建、文件名及 SHA-256，未改浏览器的系统级下载权限。测试用监听与临时证书已清理。

证据保存在 `example-cv-users/.runtime/s4-11-share/`，包括截图索引、逐浏览器 JSON、合成 SQL、Users 与 S3、独立审查、生产只读检查。真实隔离计划见 [下一轮计划](REAL-ACCEPTANCE-PLAN.zh.md)。本地工作不涉及生产 SQL、Storage、B07、Cloudflare 写入、GitHub 写入或真实 HR 通知。
