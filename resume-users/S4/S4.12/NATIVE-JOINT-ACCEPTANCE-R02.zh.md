# S4.12 原生数据库定向联合补验 r02

唯一获准的 `s412-ai-joint-acceptance-r02` 终态为 `LOCAL_PASS_CLEANED`。真实 PostgreSQL、GoTrue、PostgREST、Users Worker、Chrome 和原生 Safari 完成四项定向补验。模型由本机 Mock 返回。保留 r01 的 `STOPPED_AND_CLEANED`、未确认结算及其原始证据。[r01 原始结论](NATIVE-JOINT-ACCEPTANCE-R01.zh.md)

## 运行绑定

| 项目 | 实际 |
| --- | --- |
| 执行源码 | `7514678ce8a090a20d3267a16feb37c9dafd3fe4` |
| Worker 构建 SHA-256 | `689a8d5d0ee8b46e2d9780f3e87feaf249c3a3ce6bfcc64ad5491a73a68166e7` |
| AI 闭态候选 SQL SHA-256 | `cc50f01d3a501db53127482f094fbb68bbd67f2f411d4457cdd579bf05c94a54` |
| Users 锁文件 SHA-256 | `f2447f28fce3a1c859e10bee10cb47c57346fee24d6a1b9fa17d7b927b3ea647` |
| 服务 | PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6，使用专用回环或 Unix socket |
| 业务窗口 | 2026-11-30 16:46:50.864–16:49:06.405 UTC，2 分 15.541 秒 |
| 身份和资源 | 两个独立合成 Owner 和站点，一套独立本机服务，一代临时授权 |

预检绑定实际源码、构建、SQL、锁文件和服务版本。闭态先确认强制 RLS、原生角色及 RPC 执行范围。PostgREST 已加载正确 Schema Cache，业务关闭时返回 503／PT503。Chrome 与 Safari 使用同一绑定工件完成合成预演。预演覆盖真实页面动作、原键 DTO、会话拒绝和关闸响应分类。原生计数器把至少 8 次手动入口留给安全用例，并保留独立对账和清理额度。r01 与 r02 的实际 Worker 工件摘要不同。应用、Provider、SQL、依赖锁文件及采纳合同源码一致，r02 提交改动限于验收驱动、合成夹具和文档。

预演修正了 Safari 页面就绪等待、实际建议语言选择和固定 Mock 样例输入。正式原生运行使用修订后的驱动，运行中未替换代码、SQL 或工件。

原生运行后，独立审查发现了合成夹具的超时预留可能仍阻拦新键，以及 Safari 语言切换偶发失效。修复提交 `1d59049db3e4468e505ca4b59c12113ba2c3c5a5` 让过期预留保持原账本和预算，禁止迟到结算，同时允许另一合法键进入，并对 Safari 通过 WebDriver 点击后重新核对语言。附加两次定向合成预演和一项超时回归均通过。应用工件、真实准入 SQL 和既有原生结果的适用范围保持一致。

## 四项真实结果

| 用例 | 结果与证据 |
| --- | --- |
| A. Session 自然过期 | PASS。先为合成 Owner 的真实 Session 设定短期限，仍有效时同一身份提交获 200 并结算。随后 PostgreSQL 可信时钟自然跨过事先记录的微秒级截止时间。JWT、基础 Grant 和专项 AI 资格均仍有效，两次 GoTrue 用户确认均为 200，无浏览器刷新令牌请求。旧凭据的新请求到达 Worker 与 Admission，返回 403／42501，新增调度、预留、结算和保存均为 0。 |
| B. 急停后的新请求 | PASS。原生 Safari 的合法建议先成功。急停后，同一有效身份建议和原键 HTTP 都返回 404／`closed`。两次暖 PostgREST 连接的 RPC 都返回 200，业务状态为 `closed`。工作区 HEAD 仍返 200 并绑定原身份作用域，带 `no-store`。Safari 显示关闭结果，普通编辑可继续，项目持久状态未变。 |
| C. 真实 Chrome 双标签页 | PASS。首页自动翻译已经预留 31,500 单位且原生结算被暂挂。相同键、相同摘要重放返回 409／`pending`。另一标签页中同一 Owner 的手动建议使用不同键，返回 409／`concurrent`。两页独立的待核对状态未相互改写。PostgreSQL 只产生一条持久预留及一次结算，Mock 调度一次，原键最终回读 `complete`，Mock 结算单位为 0。用户级与日月额度另继承 r01 的原生验证。 |
| D. 删除及迟到建议 | PASS。按稳定 UUID 删除未保存的项目草稿记录后释放原结算，成功响应未恢复该记录或显示可采纳建议。另一项目的中英文值和持久内容保持一致。撤销草稿删除后，原项目英文仍为空。无自动保存、额外预留或新调度。 |

本轮模拟一次原生结算送达前失联。原请求得到 UNKNOWN，数据库仍保留 31,500 单位。等待原生合同到期后，原键回读为 UNKNOWN。急停后该原键请求被拒，独立 PostgreSQL 观察确认账本行和预算未改动。收尾保留这条预留，错误释放为 0。r01 的原始预留记录单独保存。

## 请求、隐私与安全退场

| 预算项 | 实际／单次上限 |
| --- | --- |
| HTTP／独立 SQL | 244／560、44／104。SQL 含 3 次独立收尾观察。 |
| 手动／自动／总建议 | 8／18、2／14、10／32 |
| Admission reserve／finish | 9／32、4／32。3 次真实结算，1 次按计划拦截在 PostgreSQL 之前。 |
| 原键 HTTP／RPC、保护 HEAD | 3／20、7／20、11／68 |
| 登录／基础 Grant／AI 专项资格／临时代次 | 2／6、2／4、2／6、1／1 |
| 用户显式保存／实际原生保存入口 | 0／2、0／2。继承 r01 两次真实显式保存证据。 |
| Mock 调度／外部模型／新增费用 | 4／0／US$0 |

本机 HTTPS 网关捕获并扫描 139／139 个完整响应，Chrome 95、Safari 44。Chrome 浏览器侧交叉核对 95，Safari 43；Safari 另一个初始登录响应在网关完整捕获并扫描。缺失、截断、不可读、重复、无法关联及禁止命中均为 0。原始、URL 编码及 Base64 形式的检测正控三项通过。浏览器存储、可枚举 IndexedDB、Worker 日志及 GoTrue、PostgREST、PostgreSQL 日志均完成检查。

独立连接确认 AI、业务、文本、公开读取、Outbox、文件及历史门关闭。活动 Grant、AI 资格、代次、Session、刷新令牌、临时可登录角色、私有 RPC 执行权及其他数据库连接归零。PostgreSQL、PostgREST、GoTrue、Worker、Chrome 和 Safari WebDriver 已退出或关闭其专用会话。专用监听、socket、数据库目录及临时构建均已清理。Storage 服务没有启动，文件、分享及发布没有副作用。

## 本机证据索引

本批证据位于 Users 项目的 `.runtime/s4-12/s412-ai-joint-acceptance-r02/` 私有目录。

| 文件 | SHA-256 |
| --- | --- |
| `receipt.json` | `153f07a8d56e5d4231c3eb36bdd2c8175966b1f00d545f1993a7d35a57ebc179` |
| `preflight.json` | `f01b377a3dde8ae1c78181f3cdd8ac890c2ad910784a8ce31063cbf070bc95d7` |
| `response-audit.json` | `38241ddb0ce78da16f28db2486eef2c729bc67a8702eaf19358c2dfa6acaf24e` |
| `chrome-native-r02-overlap-rejection.png` | `5e7eb5d3b8224dc7db6aa7adeb09a638ca29d7662ec16c5732b5345d2f1aeed6` |
| `chrome-native-r02-deleted-after-reply.png` | `ff4d2d773c88d5a405b81ba894b33a7ea17a293ed86490dbbad20fcf2bcaf35a` |
| `safari-native-r02-before-close.png` | `79a37b5578ea0fb2bddabcc4b203614f5e47095d9ac3671f961ee7a1e449d721` |
| `safari-native-r02-after-close.png` | `1c5496552624acba489567afd884b28dee63732d0b11c4aa3506de485a05a688` |

## 已评测模型与生产边界

GPT-6.2 Sol 是首版已评测任务的固定候选，完整质量评测 20／20。Luna 的定向复验证据保留。Sol 已在闭态适配器模型白名单内。30,000 输入及 1,500 输出 Token 的合同上限合计预留 31,500 Token。正常结果按回执输入与输出结算，结果不确定时保留预留，当前日月令牌额度继续生效。按 Sol 标准短上下文输入 US$2／百万、输出 US$10／百万估算，上述合同上限每条 US$0.075，模型费用与 Token 额度分别计账。[模型复评](MODEL-EVALUATION-R03.zh.md) · [OpenAI Sol 模型页](https://developers.openai.com/api/docs/models/gpt-6.2-sol)

正式 Worker 继续使用闭态示例。实际 Users Worker 出站到 OpenAI、正式计费及生产启动仍需独立验收。若另行批准，最小方案包含两次 Sol 调度，覆盖固定合成正例及结算回执丢失后的原键恢复，再执行零调度的权限拒绝。按每次 4,000 输入、1,500 输出，加 25% 输入和 10% 总准备金，最高 US$0.055。任何生产 AI 启用之前均需完成这项验收。

GitHub `main` 为 `05f94be89c349ae0772f5fd7b846b1f1d2d30723`，PR #99 已合并。Cloudflare Version 33 `f300cd82-59f1-4347-9e7b-d18129a9a129` 为 100%，Deployment 为 `c787cff7-c9df-4994-bf5d-1e4a67206ae5`。GitHub、Cloudflare 和生产业务写入为 0。

## 最终回归

- Users 全量 356／356、AI 定向 41／41、S2 与 S4.7–S4.11-SHARE 定向 63／63。
- S3 离线、SQL 来源和 ACL 套件复跑通过。此前的 S3 988 项通过及 4 项既有跳过仍保留。
- TypeScript、改动范围 ESLint、Users Build 和 Git 差异检查通过。
- 独立 Codex CLI 审查指出两项驱动问题，均已修复。修复后的独立复审无新增可操作发现。

## 交付准入

- `S4_12_MODEL_EVALUATION_PASS`（GPT-6.2 Sol）
- `S4_12_LOCAL_AI_ACCEPTANCE_PASS`
- `S4_12_DELEGATED_USER_ACCEPTANCE_PASS`
- `S4_12_READY_FOR_GITHUB_DELIVERY`

GitHub 准入范围为已验证的源码及闭态示例。真实 Worker 到 OpenAI 的出站验收及生产启用各自保留为后续门槛。
