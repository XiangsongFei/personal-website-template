# S4.8 Batch D r02 集中真实验收

2026-11-29（Asia/Shanghai），`s48-preview-acceptance-r02` 在一次本机真实隔离运行中完成技术和浏览器代验收，终态为 `LOCAL_PASS_CLEANED`。

- `S4_8_DELEGATED_USER_ACCEPTANCE_PASS`
- `S4_8_READY_FOR_GITHUB_DELIVERY`

[Batch D r01](BATCH-D-ISOLATED-ACCEPTANCE.md) 保留 `STOPPED_AND_CLEANED` 和原用例结论。r02 的闭态 Worker 和原生 `get_my_site` 均返回 503，原生 SQLSTATE 为 `PT503`。PostgREST schema cache 在开窗前已重载并验证。r02 使用 PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6 和真实 Users Worker。运行绑定提交 `2bff2316b92e43b866f597041b39e052bc7b5255`，构建 SHA-256 `7f7ff1816535873e8591f5c4577a4792158f31bbc7c6de5d3e439ca3ce6d3729`。M1–M7、S3.6 文本 SQL 和 S4.7 01–03 摘要与批准基线一致。开窗时，Session、JWT 和 Grant 的剩余有效期全部达到至少 1,798 秒。

## 验收结果

| 项目 | 结论 | 证据 |
| --- | --- | --- |
| A 当前草稿 | 真实 PASS | Chrome 操作实际 Dashboard，核对所有文本栏目、实时中英文、记录新增／删除／排序、指导示例、改动高亮和合法链接。关闭完整预览后返回原编辑栏目，保留表单和各栏目的未保存状态。 |
| B 已保存私人草稿 | 真实 PASS | 两位 Owner 分别读取本站。两个完整采集的正文和栏目 revision 一致后可展示，客户端再以同一工作区验证 HEAD。十个栏目可保有不同 revision。响应为 `private, no-store`，不发出 Cookie；私有草稿隐藏填写示例，切换来源保留编辑器状态。 |
| B 读取异常 | 真实链路 PASS | 原生栏目读取成功后注入一次只读传输故障，Worker 返回 503，拒绝展示不完整结果。两批读取之间完成真实 Profile 保存，revision 1 到 2，Worker 返回 409。切换至已发布来源后，迟到的真实 200 未替换页面。 |
| C 已发布快照 | 复用合成 PASS | 已发布来源在本轮浏览器显示未开放且无正文。不可变快照、未发布、撤回、权限不足、不可用、缺失字段和公开链接规则沿用合成证据。真实发布及撤回保留至 S4.11。 |
| D 资格与隔离 | 真实 PASS | 匿名 401，带另一站点选择参数 404，错误工作区 409，两个方向的跨站原生 RPC 均返回 `403 / 42501`。 |
| E 浏览器代验收 | 真实 PASS | Chrome 158 完成双语全站、桌面和 390px 移动端、三档缩放、滚动和导航定位、三款配色、两套字体、两档排版、六个栏目开关及恢复默认。原生 Safari 18.6 核对真实 Bob 私人内容、桌面／390px 预览、缩放、定位、外观及退出预览后保留草稿。 |

双轮读取能核对两个完整采集之间可观测的正文及 revision 一致性。每个栏目仍由独立数据库请求取得，本轮未验证单一事务的原子快照。

实际执行角色为 PostgREST `ecv_s3_internal_api_login`、请求 `authenticated`、GoTrue `supabase_auth_admin`、独立核验 `supabase_admin`。Alice Grant 撤销时，独立 SQL 确认其 Session 和 JWT 仍有效，随后新 GET 和 HEAD 均返回 403，原生为 `42501`。退出后旧 Session 已移除、刷新令牌不可再用，其他标签页清除私人预览。Bob 重登后仅读出自己的内容。单独推进 Bob Session 失效时间时，独立 SQL 确认 Grant 和 JWT 仍有效，新 GET、HEAD 和原生读取均拒绝，原生为 `42501`。

本轮三次文本保存均由浏览器显式触发并返回 HTTP 200。独立 PostgreSQL 连接按原键和摘要核对正文、Owner、版本链和持久回执。Alice Profile 保存 revision 1 和 2，Bob 保存 revision 1。最终记录和回执均为 3 条，发布及 Outbox 均为 0。G-READ 与 G-SAVE 均为 `LOCAL_PASS`。预览和主题操作未产生保存或发布写入。

| Owner | revision | 回执原键 | 摘要前缀 |
| --- | --- | --- | --- |
| Alice | 1 | `a67c1c59-01c6-4e78-9c84-ed69fc31aab3` | `13c0861f9b030210` |
| Alice | 2 | `b4bc7803-bdf0-442e-a660-d1779515bdcc` | `b32decec0a3bdf34` |
| Bob | 1 | `766c9c48-f142-4a89-a2e8-0264080f3d38` | `6ea7beffc3b3e58c` |

## 加载和视觉证据

计时从选择已保存来源到自动化观察到正文可见，包含浏览器驱动观察开销。请求数包含 Worker 入口与原生文本 RPC。数据来自本机单次验收采样。

| 浏览器 | 站点 | 选择至可见 | 完整预览文本 HTTP |
| --- | --- | --- | --- |
| Chrome 158 | Alice | 113 ms | 27 |
| Chrome 158 | Bob | 123 ms | 27 |
| 原生 Safari 18.6 | Bob | 186 ms | 27，含打开编辑器的整组为 39 |

单次完整预览包含浏览器 1 次 GET 和 1 次 HEAD、双轮 24 次原生读取和 HEAD 的 1 次原生资格核对。Chrome 无未捕获页面异常。控制台的两条预览错误对应故障注入 503 和读取期间版本改变 409。

- [14 张真实浏览器截图索引](../../../example-cv-users/.runtime/s4-8/s48-preview-acceptance-r02/SCREENSHOTS.md)
- [真实隔离运行清单](../../../example-cv-users/.runtime/s4-8/s48-preview-acceptance-r02/manifest.json)，SHA-256 `aadd32d4652abbf4587903cb0634bd3b80c8193eb03b79328294a4b4cb452692`
- [真实数据库、权限和清理回执](../../../example-cv-users/.runtime/s4-8/s48-preview-acceptance-r02/receipt.json)，SHA-256 `8d380268bc8339d818cddcab4f86ff18cc4ca5c651255b28256a5888022b25f0`

r02 未发现阻断性产品缺陷。仅给验收驱动增加加载计时，业务代码、SQL 和构建产物与已核验版本一致。r02 的 TypeScript、改动文件 ESLint、JavaScript 语法检查和 7 项定向回归通过。沿用同一产品构建的 Build 和 238 项 Users 测试结果。Firefox 和 Playwright WebKit 沿用已有合成证据。

## 预算和退场

| 项目 | 实际／上限 |
| --- | --- |
| 本机真实环境 | 1／1 |
| 文本 HTTP | 277／360，对账和退场预留 24 次未使用 |
| 两层保存入口 | 6／8，3 次 Worker 加 3 次原生 |
| 原键类查询及探测 | 4／8，均为闭态探测 |
| 独立 SQL 观察 | 18／24 |
| 登录／Grant／代次 | 3／4、3／4、1／1 |
| 业务开窗 | 7.646 秒／20 分钟 |
| 新增云费用 | US$0 |

独立 PostgreSQL 连接确认业务门、文本写入、公开读取及 Outbox 关闭，Grant、代次、Session、刷新令牌、额外数据库连接、临时可登录角色和 RPC 执行授权全部归零。专用进程、目录和 Unix socket 已退场，三个回环监听复查均未开放。GitHub 与 Cloudflare 写入均为 0。生产 Version 16 仍承接 100% 流量，生产缺少私有文本运行绑定。B07、现有 Docker、旧 CMS 和 Public 未被操作。

## 正式交付准入

下一次集中授权后，从当前工作树 Push 并创建单个 PR，完成 Required CI 与官方 Codex Code Review。修复后按最新 HEAD 重新核对相关证据，再以 Normal Merge Commit 合并。Cloudflare 仅上传零流量版本，并独立确认生产 Version 16 仍承接全部流量。

延期事项为主题数据库持久化、S4.11 真实发布快照读取、Hosted 与 Production 准入，以及 Edge 未安装。当前主题设置仅保存在工作区内存。
