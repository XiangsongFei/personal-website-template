# S4.11-SHARE 真实浏览器响应闭环

`s411-share-final-evidence-r02` 是本轮唯一一次真实运行。使用一份合成 ready PDF、一条测试分享及本机隔离的 PostgreSQL、GoTrue、PostgREST、Storage 和实际 Users Worker。Safari 系统落盘通过 [原始运行的后验核对](SAFARI-DOWNLOAD-EVIDENCE.zh.md)闭环，本轮 Safari 仅执行预览、应用内文件读取和撤销后的匿名访问。此前四次真实运行的结果原样保留。

- `S4_11_SHARE_LOCAL_ACCEPTANCE_PASS`
- `S4_11_SHARE_DELEGATED_USER_ACCEPTANCE_PASS`
- `S4_11_SHARE_READY_FOR_GITHUB_DELIVERY`

## 业务和响应证据

Chrome 与原生 Safari 匿名读取同一固定 Storage 版本，均核对 1,980 字节，SHA-256 为 `8694a9bbd6091ba36d9f7ac6115138c5bc1fd90782702fafc1af9f4557d6937b`。撤销时间与独立 PostgreSQL 原键观察精确一致。两款浏览器撤销后的 HEAD 均为 410，接收页面清除分享片段。创建、撤销两个历史事件与独立记录按原键和时间核对一致，网站发布计数未变化。

| 范围 | 请求 | 完整且已扫描的响应 |
| --- | ---: | ---: |
| Chrome | 154 | 154 |
| 原生 Safari | 34 | 34 |
| 独立验收客户端 | 6 | 6 |
| HTTPS 网关合计 | 194 | 194 |

六个独立客户端请求是两个工作区 HEAD、一次文件上传、一次 Owner 文件回读、一次匿名固定字节对照 GET、一次历史 GET。上一轮合成回放报告中的五个其他请求是前五项，具体为请求编号 63、64、65、66 和 117。全量 HTTP 预算另计实际服务间请求。

回复中有六个 HEAD 和一个 Safari 自动图标 404 无正文，相应响应头均已扫描。194 个请求在浏览器记录、网关记录及最终扫描中完成对账。未解释、漏捕、截断、重复、无法读取及未完成扫描数量均为 0。未发现禁止位置的实际测试 token。三个数据库表、九个日志或观察文件也用指定 token 核对，匹配为零。六张真实截图的 token 格式筛查未检出候选。缓存、Referrer 和前端存储检查均在约定的浏览器路径通过。

网关在完整捕获每个响应后记录脱敏索引。取得浏览器生成的 token 后补扫较早的内存响应，随后每个新响应立即扫描。独立交叉核对 283 个取证事件，最终 194 条请求的状态、字节数及头、正文摘要逐条吻合，每条均已使用实际 token 扫描。完整正文和原始 token 在本机进程内处理，持久化仅保存脱敏计数和摘要。

## 时间、预检和工件

验收驱动用带明确时区的整数微秒比较 created_at、expires_at、revoked_at、历史事件及原键回执。Session、Grant 和专项资格的有效期仍由 PostgreSQL 对类型化时间直接判断。调度等待才向上取整到毫秒。嵌入式 PostgreSQL 覆盖 UTC、Asia/Shanghai、Asia/Kathmandu 和 America/New_York。定向测试包括同一时刻的不同序列化、微秒级提前拒绝、DST 重叠、正向泄漏检出、截断和缺失。故意中断的合成双浏览器预检在 Chrome 成功读取后冻结写入，退场后保留已完成部分，独立扫描 122 个响应，正式结果仍标记为未完成。

真实运行绑定 `ffde7f91530c5c1b2b626c605d4253837e655ad9`。逐文件复核 341 个冻结工件，SHA-256 为 `96df00b917700f909bf4690c9f67bc5e8dcb03a6a4e5f6de2a48571244189b65`，Build ID 为 `bbeacd50-7188-453f-8364-411fc896b90c`，与上一轮真实工件逐文件一致。Node v24.22.1、Vite 8.1.6、Vinext 1.0.0，锁文件 SHA-256 `f2447f28fce3a1c859e10bee10cb47c57346fee24d6a1b9fa17d7b927b3ea647`。候选 SQL 摘要绑定于原始回执。更早工件缺少逐文件清单的限制继续保留。

## 预算和安全退场

实际 HTTP 265/640，独立 SQL 34/104，异常原键查询 0/22，Storage 创建 1 次、字节读取 7 次，登录 4 次、基础 Grant 2 条、专项资格 2 条、分享创建与撤销各 1 次、代次 1 个，云费 US$0。未启动额外真实运行。

原始回执记录 `LOCAL_SHARE_PASS_PENDING_CLEANUP` 和独立 `cleanupPassed: true`。业务门已关闭，活动分享、Grant、专项资格、会话、刷新令牌、代次、租约、角色访问、执行授权和连接归零。PostgreSQL、PostgREST、GoTrue、Storage、Worker、浏览器测试进程和监听已退场，运行专用目录已清理。GitHub、Cloudflare 和生产业务写入均为 0。

本轮临时回环证书和私钥已移除，独立校验确认该证书失去信任。Safari 下载设置保持「下载」。

Users 串行全量 314/314 通过，TypeScript、改动范围 ESLint 和八项定向测试通过。沿用逐文件核验一致的成功构建工件及 S3 988 项离线通过、4 项既有跳过的记录。此前并行首跑的登录 503 发生于会话测试的登录准备阶段。该用例将 50ms 请求超时应用于整个本机夹具，在并行负载下存在超时窗口。现有记录不足以确认当时的具体原因。

独立只读代码审查覆盖 `17aac8c..ffde7f9`，未发现问题。审查独立运行八项定向用例和差异检查。本阶段结论适用于本机验收及 GitHub 交付准入。正式分享域名、Cloudflare 边缘、生产日志及生产启用继续独立准入。

证据位于 `example-cv-users/.runtime/s4-11-share/s411-share-final-evidence-r02/`。原始回执 SHA-256 为 `c88f843346cb657d1676a09c393e94702040847d12ecfb4b390e3c9f5ae1c545`，原始观察 SHA-256 为 `5a05da016281e032ec954a2f329f92130133a1222bc56d7a30ccadf8daf3f815`。
