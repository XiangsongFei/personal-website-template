# S4.11 本地验证

| 验证 | 结果 |
| --- | --- |
| Users 自动化 | 290 PASS，包括 S2、S4.7、S4.8、S4.9、S4.10 回归及 7 项 S4.11 事务与 Worker 用例。 |
| S3 离线 | 988 PASS、4 历史 SKIP，另有 Python 原生、SQL 和 ACL 检查通过。 |
| TypeScript、ESLint、Build | 通过。ESLint 覆盖本批修改的 TypeScript 和测试文件。 |
| PG17 语法检查 | 83 条 SQL、12 段 PL/pgSQL 通过解析。没有执行 SQL 候选。 |
| Chrome、原生 Safari、Firefox、Playwright WebKit | 当前构建合成示例 PASS。覆盖桌面中文、390px 英文、发布、更新、撤回、重新发布、示例快照和草稿保留。 |
| Chrome 和原生 Safari 的 Owner 候选 | 当前构建合成 PASS。通过实际本地 Worker 核对真实界面和模拟 RPC，确认丢失回应后页面重载只发原键核对，随后读取已确认快照并撤回。 |
| Edge | NOT_RUN，本机未安装 Microsoft Edge。 |

SQL 摘要如下。

- 01 基础与资格 `6253da02c01791f80e5287671d71a330eec13f77558ac54a007fa55e5a366a51`。
- 02 发布事务 `46c3005d44e6c557495629fa8a329c6396afad48739a20cb9d1744c21713c606`。
- 03 公开投影 `2c71ee78d4d75d07431a48ab42392d98f847edf86eec2026e7545536c2009638`。

独立本地审查指出显式选择旧快照时需要绑定其修订。当前请求同时绑定当前已保存稿件的 CAS 向量与用户审阅的旧快照向量。单测覆盖旧快照修订不匹配和合法选择。修正后的独立审查无可行动发现。审查进程的环境缺少 npm，自动化结果来自另行执行的完整本地测试。

证据留在 `example-cv-users/.runtime/s4-11/`。 `baseline/post-promote.json` 为 Version 27 切流后的只读回执。 `current/` 包含四款浏览器的当前构建截图、结果与测试日志。 `local/`、`final/`、`recheck/`、`verified/` 和 `native-candidate/` 保留早期证据，包括 Safari 原配对问题和两款浏览器首次验收驱动的选择器错误。当前运行通过且专用资源已经释放。

生产只读复核中，登录返回 200，匿名 Dashboard 和历史页返回 303，历史脚本返回 200 且 SHA-256 等于工件清单。历史、Introduction、文本保存、私人预览、文件、发布、AI 与 Outbox 的关键路由均返回 404 和 no-store。本轮 Cloudflare API 回读仍为 Version 27 100%，GitHub main 仍为 `c10cb169f6d9f5bbcdfb4030c19c16f2887e0984`。GitHub 和 Cloudflare 写入均为 0。
