# S4.11-SHARE 最终本机真实补验

`s411-share-reauth-r01` 使用一次独立的本机真实运行。达到 `S4_11_SHARE_LOCAL_ACCEPTANCE_PASS`。Safari 系统落盘保留为人工验证项，`S4_11_SHARE_DELEGATED_USER_ACCEPTANCE_PASS` 和 `S4_11_SHARE_READY_FOR_GITHUB_DELIVERY` 尚未授予。

后续单独授权的两项补验见 [最后两项证据补验](FINAL-EVIDENCE.zh.md)。

原 r01、r02 的回执和停机结果保持原样。r02 的四份原生 PDF、英文 V1/V2 固定版本、匿名接收、Chrome 实际下载、撤销、并发、原键恢复及回滚继续适用。本轮仅重新建立两个合成账户与两份合成 PDF。运行工件和候选 SQL 的 SHA-256 与原 r02 一致。

## 可信时间和真实自动过期

PostgreSQL 会话为 `Asia/Shanghai`。独立查询确认 `expires_at` 为 `timestamptz`，比较 `clock_timestamp()` 和失效时刻的 Unix epoch。没有改系统时钟或分享有效期。

| 观测 | 真实结果 |
| --- | --- |
| 持久化失效时刻 | `2026-11-30T08:45:50.679600Z` |
| 首次匿名 GET | 200，1,959 字节。同一次读取完成后数据库为 `08:44:50.758233Z`。 |
| 等待后的独立查询 | `08:45:51.019586Z`，随后用同一链接发起新 GET。 |
| 到期后 GET | 410，零字节，`private, no-store`。再次查询确认链接未撤销，Owner 和 Reader 门均开启。 |

Alice 中文 PDF 原生版本为 `43cac137-c859-442f-87c6-b4e28d1fd5d2`，1,959 字节，SHA-256 为 `39ce4e59300666783c289be69520e998b48e1f0ba515d009db02f29cc7c8e47a`。Bob 英文 PDF 1,964 字节，原生版本 `c871c49e-e9a5-42e1-bc14-8fe2639e0b77`，SHA-256 为 `3337cefff1aeb341810456d18f047d73acab08f8a002e01ca64bc6fd7c16826d`。实际 Storage 版本、Owner 私有回读和接收方的相关文件字节分别核对。

## 权限、历史和浏览器

- **撤权矩阵**。独立测试专项资格到期、基础 Grant 撤销、短时测试 Session 自然到期。每次核对其余条件仍有效。暖连接中的管理请求和原 JWT 均被拒绝，原 JWT 调用返回 SQLSTATE `42501`。普通角色直读及直接 RPC 为 `42501`。匿名、无读取租约和其他租户对实际私人对象的直接 Storage 调用均被拒绝。错绑工作区返回 409，跨租户管理返回 404。紧急关闸后暖接收请求返回 404。
- **S4.10 历史**。Users Worker 返回 Alice 的 4 条及 Bob 的 1 条分享事件，与独立 PostgreSQL 的站点、主体、动作、原键和回执逐项一致。重复撤销、无权、失败和未知原键查询未增加成功事件。两站历史隔离，未产生正式发布或快照。
- **换号**。Chrome 和 Safari 均经实际账户页面退出并重新登录 Bob，未保留 Alice 的私人列表、确认界面或待核对元数据。Chrome 将已取得的 Alice 列表响应推迟至 Bob 登录后，该响应未替换 Bob 视图。Alice 旧会话返回 401，已有有效接收链接仍返回 200。
- **Safari 下载**。实际匿名 Safari 下载 Blob 的 1,959 字节及 SHA-256 与固定原生对象相同。撤销后 Safari 新下载请求被 Worker 以 410 拒绝，页面清除 PDF 视图。同一端点的独立 HTTP 复查也返回 410。当前 Safari 未配置专用下载目录，系统落盘仍为人工项。

## 泄漏排查及证据边界

用四个实际测试 token 核对三个数据库表、八个本机日志或观察文件，以及 27 个通过验收客户端捕获的 HTTP 响应正文与响应头，没有发现原始 token。历史结果单独排除 token、PDF 正文和 Storage 路径。Safari 接收页核对了 URL 片段、localStorage/sessionStorage、Referrer、资源请求、Cookie 隔离和 Service Worker 控制状态。响应经真实 Worker 验证 no-store、MIME 与附件头，浏览器路由与日志检查记录在案。七张截图经本机文字识别专项筛查，未检出疑似 token 格式。

上述 27 个响应未逐字节覆盖所有浏览器发起的网络流量。浏览器撤销重试有状态和界面证据，浏览器重试的响应正文未单独留存。正式域名、Cloudflare 边缘缓存及生产日志仍需独立准入。

后续补强了本地隔离 Worker 的响应取证。验收驱动在内存中检查响应头和实际转发的正文，只归档路由分类、计数及脱敏匹配结果。最终 Chrome／Safari 合成回放扫描 313 个响应，覆盖 Chrome 201、Safari 83、其他验收客户端 29。四个合成 token 的匹配数为零。Safari 撤销后的一次 PDF 请求在回放中返回完整的空正文及 no-store，全部合成资源已退场。此回放见 `driver-rehearsal-FppgPN/observations.json`。归档的真实运行仍只覆盖原先捕获的 27 个响应。

## 预算及清理

| 项目 | 使用量 |
| --- | ---: |
| HTTP（含浏览器自动请求与服务间请求） | 467 / 1,000 |
| Storage 原生创建／回读 | 2 / 8、10 / 96 |
| 独立 SQL／原键 | 57 / 160、2 / 40 |
| 登录／基础 Grant／专项资格 | 6 / 8、2 / 6、5 / 12 |
| 分享创建／撤销入口 | 4 / 16、4 / 16 |
| 上传入口／Storage Permit／代次 | 2、2、1 / 1 |
| 新增云费用 | US$0 |

独立连接确认分享、文件、历史、公开读取、发布及 Outbox 闭态。活动链接、Grant、专项资格、Session、刷新令牌、Permit、读取租约、代次、临时登录、RPC 权限和连接归零。专用 PostgreSQL、GoTrue、PostgREST、Storage、Worker、Safari driver、监听和临时目录均已退场。GitHub 和 Cloudflare 写入为 0，生产与 B07 未参与。

## 工件及回归

- 真实运行绑定 `60ae667dd1e57cc3f79c1b7fc335ff49721c9c55`，产品工件 SHA-256 `48c0f3e16a58f11fde99e5f8a11d4fd23d55de5e96be6e6cc9bb6e6b8b47abae`。
- 两次最终回归构建均通过。相同产品源码两次构建生成了不同的 Vinext Build ID，产物路径、相关资源及清单随之变化。真实运行证据仍绑定上列工件 SHA-256。回归构建记录为 `reauth-build-final-v1.json` 和 `reauth-build-final-v2.json`。
- 私有运行目录 `example-cv-users/.runtime/s4-11-share/s411-share-reauth-r01/`。
- 原始回执 SHA-256 `b280b3ee0518b05f8cb9d095403f05722e02487486eec3b644ba9332ee3ee31f`。原始观察记录 SHA-256 `fcead5cd6c0578c35875548d9dfc6bae0c0f2fa19e607d23626fe7a759926703`。
- 独立审查指出 Safari 落盘和浏览器响应扫描的证据边界。判定已按上文限定，原始运行结果保持不变。
- 最终 Users 306/306 通过，S3 离线 988 通过、4 项既有跳过。S2 账户及 S4.7–S4.11 的适用用例包含在全量回归中。TypeScript、改动范围 ESLint、Build 和嵌入式 PostgreSQL 非 UTC 的一分钟到期回归通过。
