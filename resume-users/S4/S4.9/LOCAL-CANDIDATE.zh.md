# S4.9 私有文件本地候选

## 功能与证据范围

- 文件与媒体在隔离模式、显式候选开关和私有服务绑定同时存在时进入 Dashboard 导航。生产和匿名文件路由保持闭态。
- 头像支持上传、选择不可变资产、替换、移除引用、右侧预览和当前草稿完整预览。项目图片以已保存项目 UUID 关联。移除或替换引用保留旧资产、字节和历史引用。中英文 PDF 分开管理，仅通过当前会话的受保护下载交付。已发布来源与公开文件地址留待 S4.11。
- 图片继续采用 PNG 严格解码、CRC、2,000,000 像素及 64 KiB 限制。文件名规范化并拒绝路径、控制字符及过长名称。PDF 暂限 5 MiB 和 20 页的静态 PDF 1.x，要求常规交叉引用表，拒绝超出范围的结构、加密、增量修订、交互表单和活动内容。PDF 不嵌入工作区或预览。部分常用工具生成的压缩对象索引 PDF 当前会被拒绝，合成验收使用静态 PDF。
- Users Worker 每次验证当前账户及 SID，以服务绑定传送短期凭据。实际适配器另外验证站点、原生 Session 和资格，事务状态改变时重新校验。内容必须属于当前站点且已 ready，长度和 SHA-256 匹配。PNG 回读再次做完整校验。请求失败后保留当前 UID/SID 下的原请求键，刷新不自动重新上传。文件 HTTPS 响应使用 no-store。下载不使用签名链接。已下载的副本由下载方持有。
- 本地闭态 SQL 使用组合外键约束住站点、资产、对象版本、历史和未来快照引用。引用事务与 S4.7 共用站点锁，使用 CAS 和原键回执，核对当前项目及文件类型，同步写入审计。该 SQL 无运行态 RLS 策略、开放迁移或调用授权。后续实际运行需要独立资格绑定、专用执行角色及独立观察。
- 文件引用独立于 S4.7 文本保存。当前草稿使用当前文件目录，已保存私人预览在读取文本前后核对同一站点和同一文件引用版本。任一来源不一致时停止展示，合成测试单独验证。两次文件目录读取与 S4.8 文本复核仍是独立请求，不具备数据库原子快照的证据。这轮未开放版本恢复、文件物理回收或任何发布能力。

## S3.5 复用依据

按归档索引核对暂停结论、恢复指南、重启阻断和依赖矩阵。继续用已冻结的 PNG 解码、元数据验证、受保护回读、不可覆盖请求和原键核对逻辑。原生三段专用流程仍是首个真实 PNG 的合同，顺序为 prepare、claim、原生 create-only POST、authorize-verify、专用校验回读、Seal、ready、独立对账。原流程的独立撤权和关闭证据要求一并继承。

历史证据适用于当时的版本和测试范围。归档有 PNG 离线 122/122、Gate 0 42/42 和 S3.7 离线 423/423。B07 四组历史托管功能通过，严格差额仍包括同请求 RLS/角色、暖缓存撤权和正文及 .info 终态。此前真实正向 PNG 在 prepare 被拒，后续 POST、校验与 ready 没有运行。其直接阻断是同一 run 中 Owner/SID、Worker/SID、站点、代次、Grant/Permit、三个原键与实际事务未绑定。历史 Storage 锁为 1.98.0，SDK 2.117.2。当前候选未核验新的实际 Storage 版本。

## 真实运行路线

**首选本机独立实例。** 复用 S4.8 已证明的 PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6 和实际 Users Worker，另为 Storage 固定独立版本、数据根目录、迁移和原生观察路径。优先准备上游 Storage API 的可复现构建和独占文件后端，核对这台 ARM64 Mac 实际可运行的服务和二进制来源，再决定用独立进程或另行批准的独占运行环境。需要一条真实请求同时证明原生请求 ID、SQL 执行角色、对象版本与实际权限。若服务未提供足以证明同请求、选版和缓存来源的观察能力，保持闭态。S4.8 文本环境从未启动 Storage。现存 Docker、UTM 与 B07 不在方案内。[Supabase Storage 源码与版本](https://github.com/supabase/storage) · [Storage RLS](https://supabase.com/docs/guides/storage/security/access-control)

**托管仅作后备。** 仅当本机路线存在明确的不可满足条件，且新独立目标有空闲 Free 配额时，再单独批准。公开 Free 方案列出 1 GB 文件存储和最多两个活动免费项目，仍需核对账户实际配额、Direct PostgreSQL 的 IPv4/IPv6 和 TLS 可达性、非绕过 RLS 的角色权限及平台实际 Storage 版本。不能满足独立 CA、执行角色或原生版本观察时保持阻断，不购买 IPv4、开付费计划或改内部角色来解锁。[Supabase 价格](https://supabase.com/pricing) · [活动免费项目数量](https://supabase.com/kb/faqs/platform/database-only-cost) · [连接方式](https://supabase.com/docs/guides/database/connecting-to-postgres)

使用短期账户资格和受保护 HTTP 读取，不发签名 URL。若未来使用签名 URL，须分别验证期限、暖缓存和撤销路径。存储签名和 Auth 密钥相互独立，撤销当前应用资格不能作为已签发链接失效的证据。[私有文件交付](https://supabase.com/docs/guides/storage/serving/downloads) · [签名密钥](https://supabase.com/docs/guides/storage/security/signing-keys)

## 本轮运行证据

- 本地代码提交 `27eb496a8688e189321a60f7b544ad45d95c1598`，起始 main 为 `07cae5e1911482e217f86a69596242075e89dca6`。TypeScript、定向 ESLint、构建、299 项自动化和 S4.7 编辑状态 3 项通过。S4.8 Chrome 预览及跨窗口会话回归单独运行通过。SQL 和 PL/pgSQL 仅做离线语法验证。
- Chrome 158 和原生 Safari 18.6 使用实际构建的 Users Worker 与合成数据适配器。均验证头像、稳定项目 UUID 关联、中英文 PDF、当前及已保存预览、两次文件引用读取不一致时隐藏预览、刷新后按原键查回、账户切换清理。两次浏览器演练完成后，专用 Worker 回环监听均经探测关闭。
- 私有截图和脱敏日志位于 `example-cv-users/.runtime/s4-9/development/`。其中 `chrome-files.png`、`chrome-full-preview.png`、`chrome-saved-preview.png` 和相应的 `safari-*.png` 均来自实际浏览器。合成环境包含两个 Owner，所有对象均为测试夹具。
- 本轮真实 PostgreSQL 和 Storage 验收为 `NOT_RUN`。离线预检终态为 `BLOCKED_UNBOUND`。没有启动真实资源或文件业务门，GitHub 与 Cloudflare 写入均为 0。

## 后续路线图 · HR 限时 PDF 分享

S4.11-SHARE 拟支持为 HR 创建可提前撤销的私人 PDF 分享链接。中英文 PDF 独立选择，每条链接绑定指定资产和文件版本。提供 1 天、7 天或 30 天快捷选项，也允许用户确认自定义期限或明确到期时间。期限上下限由 S4.11-SHARE 确定。[GitHub Issue #84](https://github.com/XiangsongFei/personal-website-template/issues/84)

分享仅授予读取选定 PDF 的权限。网站公开状态、人才库和后台权限各自沿用现有授权，B07 的 30 分钟运行资格继续独立。S4.10 提前规划签发、访问、到期及撤销审计事件，S8–S10 再评估绑定指定 HR 身份。该需求列入后续阶段，S4.9 的交付门槛仍为私有文件功能和必要安全验收。

## 后续正式 Storage 图片格式兼容

Hotfix 04 的普通静态 HEIC/HEIF 支持属于浏览器本地体验。后续正式 Storage 格式升级需要单独核对原始字节、MIME、文件版本、解码、Verifier、受保护回读，以及 RLS、ACL 和 Permit。生产继续使用既有文件合同。
