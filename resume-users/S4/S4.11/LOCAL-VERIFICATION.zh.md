# S4.11 本地验证

| 验证 | 结果 |
| --- | --- |
| Users 自动化 | 288 PASS，包括 S2、S4.7、S4.8、S4.9、S4.10 现有回归和 5 项 S4.11 定向测试。 |
| S3 离线 | 988 PASS、4 历史 SKIP，另有 Python 原生、SQL 和 ACL 检查通过。 |
| TypeScript、ESLint、Build | 通过。ESLint 覆盖本批修改的 TypeScript 和测试文件。 |
| PG17 语法检查 | 24 条 SQL、3 段 PL/pgSQL 通过解析。候选 SHA-256 为 `aace8e01ee6791c84b34f5ac3f997582657a769be080d5c125c512e1eb1d9994`。本轮数据库执行为 0。 |
| 独立 Codex CLI Review | 本地产品代码及候选复核完成，无可行动发现。 |
| Chrome、Firefox、Playwright WebKit | 最终构建合成 PASS。桌面中文、390px 英文、首次发布、更新、撤回、重新发布、示例快照和草稿保留。Chrome 另核对点击弹窗外返回预览。 |
| 原生 Safari 18.6 | 早期本地构建合成 PASS，保留截图。最终构建出现 Safari 自动化配对会话占用，最终整轮复验待完成。 |
| Edge | NOT_RUN，本机未安装 Microsoft Edge。 |

证据留在 `example-cv-users/.runtime/s4-11/`。 `baseline/post-promote.json` 为 Version 27 切流后的只读回执。 `verified/` 包含 Chrome、Firefox 和 Playwright WebKit 最终截图与结果。 `local/safari/` 为原生 Safari 的早期通过证据。 `final/safari/`、`recheck/safari/`、`verified/safari/` 保留后续失败证据。本机测试后验收驱动已释放，专用证书临时目录已清理。

生产只读复核中，登录返回 200，匿名 Dashboard 和历史页返回 303，历史脚本返回 200 且 SHA-256 等于工件清单，历史、Introduction、文本保存、私人预览、文件、发布、AI 与 Outbox 的关键路由均返回 404 和 no-store。Cloudflare API 收尾回读仍为 Version 27 100%。GitHub 和 Cloudflare 写入均为 0。
