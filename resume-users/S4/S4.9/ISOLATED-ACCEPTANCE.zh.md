# S4.9 本机真实验收

当前结论见 [r09 最终联合验收](#r09-最终联合验收)。以下保留此前各轮方案、回执和结论。

## 最初验收方案

本方案覆盖一次独立本机实跑，含技术验证和 Chrome、原生 Safari 代执行。用户已批准满足全部前置条件后执行一次。实跑前必须把真实资格、原始凭据来源和独立数据库观察器接入当前适配器，证明路径闭态可控。

## 启动与绑定

1. 从最终本地 Commit 构建，用 `node scripts/s49/preflight.mjs` 记录 Worker 入口 SHA-256、M1–M7、S3.6、S4.7 01–03 及 S4.9 闭态 SQL 摘要。输出只做离线盘点。后续实跑清单还应包括完整部署产物、明确批准的 S3.5 SQL 与 Storage 迁移摘要、可执行文件及版本、实际资源身份、资格/ACL 和独立关闭脚本。先验证清单和干净工作区，再安装核准集合。
2. 新建一次专用回环套件。数据库和 PostgREST 使用独立 socket，Storage、Auth、Users Worker 用独占回环监听，私有 bucket 和文件后端使用专用根路径。用两个合成 Owner／站点和一个最低权限的合成 Worker 身份。浏览器只使用 Owner 会话。数据库观察角色与写入/验证身份分离。
3. 确认闭态安装、PostgREST schema cache、私有 bucket、拒绝预期、公众读与 Outbox 关闭。核对原生登录角色和有效角色，验证原始对象版本、时间源、请求 ID 和客户端响应的关联。先绑定同一代次下三个授权命令的 Owner/SID、站点、Grant、Worker/SID、Permit、运行 ID 和原键，再执行一项闭态原生核验。无法绑定就留存证据退场。
4. 开窗前正常 Session、JWT 和普通 Grant 至少余 25 分钟，建议总寿命 30 分钟。业务窗 20 分钟固定截止。另为单独的过期用例准备短 Session，保持它的其他资格条件独立有效。撤权组保持 Session 有效，只撤目标 Grant。过期与撤权分别核对原生错误和副作用。

## 顺序、证据和预算

| 顺序 | 业务用例与应留下的证据 |
| --- | --- |
| 1 | Alice 最小 PNG。验证 prepare、单次 claim、POST create-only、独立回读、Seal、ready 及原键持久回执。独立获取对象版本、实际字节长度、MIME、SHA-256、原生请求 ID 和角色。原生写/读证据独立于 UI。 |
| 2 | Alice ready 读取、Chrome 与原生 Safari 实际头像、Bob 和匿名拒绝。保存标准化 HTTP 状态、no-store 与实际回读。确认未验证对象及临时资格隔离。 |
| 3 | 原键重复、回复丢失按原键核对、绑定项目 UUID、头像替换/摘除、CAS、历史保留。独立 SQL 核对修订、回执、审计、旧对象和双站隔离。 |
| 4 | PNG 成立且相应入口已绑定时，验证私有项目 PNG、中文 PDF 与英文 PDF 各自的 Storage 字节、SHA-256、回执及受保护下载。额度不足或 PDF 资格未获得时记 NOT_RUN。 |
| 5 | 分别验证撤 Grant 与 Session 过期，拒绝新读取、写入及直接路径。分别核对实际角色、错误码和无数据库、Storage 或审计副作用。 |

上限建议 **240 次受保护 HTTP**，含实际 Workers、Auth、PostgREST 和 Storage 内部链路。业务及闭态核验分配 200 次，原键及安全收尾预留 40 次。子预算为保存类入口 14、原生 create 6、Storage Owner/Verifier 回读 32、原键查询 12、独立 SQL 观察 28、密码登录 4、短 Grant 4、Worker Permit 6、短代次 1，新增云费 US$0。设置计数器按实际请求层累计。开窗前按真实链路重算，不够则先缩次要浏览器操作和独立重复读。安全收尾不受业务子预算影响。

## 停止与独立退场

发生权限漂移、跨租户泄漏、哈希/版本差异、事务 UNKNOWN 或无法证明版本来源时立即停止关联业务。对已登记原键只做独立对账，禁止重派额外 POST。通过独立连接证明业务门、文件写入、公开读取和 Outbox 为关闭，Grant、Permit、代次、Session、刷新令牌、租约、临时登录角色、临时执行授权及业务连接归零。先核对留存保护的审计与回执，再停止专用浏览器、服务和 socket，确认专用回环监听为空并退场目录。报告保留真实 PASS/FAIL/NOT_RUN/UNKNOWN、脱敏证据、实际用量和前后基线核对。生产、B07、旧站、既有 Docker/UTM 及正式云资源不在此次验收范围内。


## 本机 Storage 闭态组件证据

在 macOS ARM64 上用 Node 26.13.1、npm 12.2.1 从官方 Storage v1.98.0 源码 `91f67257be5624d80e91bb133e6a786f4ceca903` 构建。使用 PostgreSQL 17.12 独占 Unix socket、Stock Storage API、原生文件后端及回环监听，`GET /status` 返回 200。独立 SQL 查到对象表启用 RLS、Storage 登录角色无 BYPASSRLS、对象与 bucket 均为零。Storage 进程、数据库、专用目录及监听已经退场。组件探测没有开启业务门、分配业务资格或发出任何受保护对象请求，正式运行机会尚未消耗。[官方 Storage 源码](https://github.com/supabase/storage/tree/91f67257be5624d80e91bb133e6a786f4ceca903) · [组件回执](../../../example-cv-users/.runtime/s4-9/closed-storage-component/receipt.json)

独立 Storage 的读取路径已适配上游 `versionId`。在发出请求前将独立追踪 ID 与 Permit 一起绑定。上游请求日志只能证明路由、HTTP 状态和 JWT 角色，实际 SQL 有效角色、资格结果和原生对象版本仍须由独立数据库证据证明。上游上传在同一 HTTP 请求里会进行初次和最终 RLS 校验，不能按每次校验消耗 Permit。须将 Permit 绑定唯一原生请求，并以已提交的对象版本消费。GoTrue 2.198.0 ARM64 官方制品已校验，尚未与本轮数据库和 Storage 的 JWT 来源连接。

候选 `02-native-binding-review.sql` 已把运行窗口、真实签发凭据及两个 SID、三个原键和已提交事务、原生追踪租约及已选版本纳入闭态数据库合同。该候选未安装，无运行授权。下一阶段需要把受限命令、精确 RLS 与数据库证据读取器接线，并核验临时执行角色后才能开门。

闭态目录核验 `closed-storage-policies-r05` 已在新建 PostgreSQL 17.12 与原生 Storage v1.98.0 安装 S4.9 01–06，前置 Auth 使用官方 GoTrue 2.198.0 迁移。独立目录读回确认四条对象策略。普通用户没有对象更新和删除权限，匿名没有策略函数执行权，Owner RPC、Verifier 登录和独立观察登录均关闭。对象、bucket、Session、运行和 Permit 均为 0。所有专用进程、监听和目录已清理。[闭态目录回执](../../../example-cv-users/.runtime/s4-9/closed-storage-policies-r05/receipt.json)

S4.9 本机适配器已经组合 Unix-socket Owner RPC、单次领取、原生上传及版本限定回读、独立 PostgreSQL 证据、Seal 和原键回执。创建对账要求原生策略记录中的事务号与提交对象的 `xmin` 匹配。合成回放走完整适配器，验证了 Seal 后回复丢失、按原键查回、重放不新建对象及 Bob 被拒。正式开窗仍需核对真实 GoTrue/PostgREST 启动绑定、同一运行的 Grant/Session、完整浏览器预演和计数清理。闭态探测累计受保护请求和原生创建均为 0。


闭态原生服务核验 `closed-native-services-r04` 在同一 PostgreSQL 17.12 上启动了 GoTrue 2.198.0、PostgREST 16.6、Storage 1.98.0。独立匹配 GoTrue 公布的 ES256 公钥与 Storage、PostgREST 的验证配置。PostgREST 使用权限为 `0600` 的 Unix socket，加载 `site_api` 的 21 个 RPC。PostgreSQL 连接日志确认专用 API 角色通过本地 socket 登录。SQL 01–07 已闭态安装，文件与文本门、公开读取和 Outbox 均关闭。启动辅助表无范围和事务记录，普通用户无法执行辅助命令。业务会话、对象、bucket、受保护请求和原生创建均为 0。退场后 API 临时角色已改回禁止登录，各服务和专用目录均已清理。正式运行仍未计次。[原生服务回执](../../../example-cv-users/.runtime/s4-9/closed-native-services-r04/receipt.json)


`closed-grant-bootstrap` 已闭态验证临时配置的装载和恢复。独立数据库连接核对原有 M4/M7/M5 路径涉及的八个函数体摘要与目录权限。业务门的原物理约束保持关闭，资格范围、Grant、Permit、Session 均为 0。记录仅证明原生目录和退场合同。针对指定三个合成身份的资格编排、请求计数及构建版 Users Worker 的 HTTPS 请求已分别完成合成验证。仍需把浏览器预演与正式收发、独立对账及一体化清理接到同一执行入口。[闭态资格回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap/receipt.json)


`closed-grant-bootstrap-r02` 核验了同一启动与关停入口上的专用私有 bucket、对象版本和 MIME 配置。受保护 HTTP 和对象创建为 0。独立连接在服务关闭后确认会话、刷新令牌、临时连接、执行授权和资格范围归零，专用目录已删除。首个 PNG 阶段现在接入了真实路径的凭据、三个授权请求原键、创建前 pending 拒绝、版本和回执的独立读回，以及按原键处理不确定结果。Chrome 和原生 Safari 用同一浏览器操作入口重跑了合成文件流程。正式业务仍需完成整套用例连同预算的合成预演，并核对实际绑定后才可启动。[闭态资源与退场回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r02/receipt.json)


## 正式 r01 结果和定向修复

`s49-private-assets-acceptance-r01` 使用本地提交 `6d72cd86d1c2102dc7066551e5133e83cd9e86d9`。真实 GoTrue 完成三次登录，M4/M7/M5 经 PostgREST 创建两个站点并签发两个 Grant，建立一个短代次。文件目录的 `s49_file_authority` 在原生 PostgREST 返回 HTTP 403，文件上传尚未提交。原始回执中的 PNG `UNKNOWN` 保留。实跑记录没有文件原键、保存入口、Permit、直接 Storage 读写和对象创建，其他文件和真实浏览器功能用例均为 `NOT_RUN`。[正式回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r01/receipt.json) · [运行观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r01/observations.json)

终态为 `STOPPED_AND_CLEANED`。使用 31/240 次受保护 HTTP、3/28 次独立 SQL 观察、3/4 次密码登录、2/4 条 Grant、1/1 个短代次。文件操作入口、Storage 创建与回读、原键查询及 Permit 均为 0，云费 US$0。独立连接确认关闸、撤权、会话和刷新令牌清除，临时登录、连接和 RPC 执行权限归零。专用服务、socket、监听和目录已退场。

闭态回归 `closed-grant-bootstrap-r03` 在实际 GoTrue 表结构下复现原列授权仍被 RLS 隐藏的情况。修复使用应用私有的会话有效性布尔检查，Owner、Storage 和 Verifier 共用，只为受限角色提供执行权。独立核验有效会话为真、过期及错绑均为假，普通和匿名角色无法调用。回归夹具已回滚，GoTrue 基础角色、权限及 RLS 策略沿用原合同。候选修复未取得正式真实文件证据。[闭态修复回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r03/receipt.json)

正式运行机会已用。后续最小复验须在另行授权的独立运行验证同一真实 Owner/Worker 的目录授权和首个 PNG，核对原生角色、三步 Permit 原键、对象版本、字节摘要和持久回执，再执行剩余跨站、撤权、头像、项目图片及中英文 PDF 用例。当前未达到交付准入。


修复后的 `closed-grant-bootstrap-r04` 在 PostgreSQL 中调用了完整的 `s49_file_authority` 和 `s49_file_catalog`，有效 Owner 获得本站目录，未绑定的 Worker、Worker 会话过期和 Grant 撤销均返回 SQLSTATE `42501`。此回归仅使用事务内夹具，回滚后业务会话、站点、运行及目录临时执行权限已清除。保护性 HTTP 和 Storage 对象创建均为 0。正式 r01 证据保留，修复仍待真实 JWT 和 PNG 复验。[Owner 目录回归回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r04/receipt.json)


Chrome 合成回归已覆盖中文 PDF 替换、英文引用保持、刷新后的浏览器下载、旧字节读取，以及陈旧版本返回 409 且不生成操作。正式驱动复用同一浏览器步骤，另以独立 SQL 核对历史引用、两个原生对象版本、字节摘要和审计。该组额外占用三个操作入口，只有预留权限检查额度后才可执行。浏览器下载的响应头和字节直接从原有下载步骤核对，减少了双语 PDF 组的重复受保护读取。正式 r01 的 PDF 结果继续为 `NOT_RUN`。


项目图片的 `closed-grant-bootstrap-r05` 回滚用例调用了实际 PostgreSQL 图片关联与文件目录函数。用例核对项目改名和排序后仍以原 UUID 关联，项目方法 UUID 被拒绝，移除项目后当前目录隐藏引用且历史仍保留。夹具在同一事务回滚，实际对象创建和受保护 HTTP 均为 0。浏览器合成回归通过正常编辑器创建、改名、重排和保存项目，实际刷新页面后再打开已保存草稿的完整预览，图片仍显示在原项目且没有出现在另一条记录。正式文件运行仍需真实项目文字与文件共用的受限入口，以及独立对象回读证据。[项目关联 SQL 回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r05/receipt.json)


保存对账现按当前用例记录实际进入适配器的上传和引用操作，包含站点、Owner、会话、Grant、原键和摘要。未确认状态会冻结后续写入。对账只读取同一身份的原键，并用独立 SQL 核对引用历史和审计，或核对上传的原生对象版本、事务和验证摘要。合成断线测试确认引用保存丢失回执时不会使用上一条上传原键。闭态 PostgreSQL 回归确认有历史的引用能匹配，没有原生对象的上传继续未确认。此回归受保护 HTTP 和对象创建均为 0。[对账 SQL 回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r06/receipt.json)


`closed-grant-bootstrap-r07` 使用事务内合成身份和 Permit 验证已安装的 Storage 与 Verifier 权限判断。绑定的委托会话通过创建权限判断，Owner 直接创建、错误追踪键、错误对象路径、覆盖写，以及读取待验证对象均被拒绝。Verifier 能定位有效 Permit，在原生对象登记缺失时拒绝授权。委托会话过期后，两条路径均拒绝。事务编号来自独立的空诊断事务，仅充当夹具。没有原生对象、验证授权或 ready 记录产生。夹具已回滚，受保护 HTTP 和对象创建均为 0，退场已核验。[委托权限回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r07/receipt.json)

## 正式 r02 结果

`s49-private-assets-acceptance-r02` 使用提交 `5d8e174f8ac6de29246971be5d0e171de5a8ce5a`。PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、Storage 1.98.0 和实际 Users Worker 在独立回环环境执行。PostgREST 以权限 `0600` 的 Unix socket 加载 21 个 RPC。闭态安装、绑定和本轮 Chrome、原生 Safari 及完整 PNG 合成预演均有独立记录。

Owner 目录 **PASS**。Alice 和 Bob 各用真实 GoTrue Session 与本站 Grant 获得 HTTP 200、不同站点 ID 和空目录。匿名返回 401 `IDENTITY_REQUIRED`，Bob 携带 Alice 工作区范围返回 409 `WORKSPACE_CHANGED`，响应均为 `no-store`。原生 `s49_file_authority` 和 `s49_file_catalog` 均返回 200。Chrome 截图记录 Alice 的实际目录。[目录截图](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r02/screenshots/chrome-real-owner-directory.png)

PNG 整体 **UNKNOWN**，原生创建步骤 **FAIL**。prepare 和 claim 经 PostgREST 成功，独立 PostgreSQL 查询证实两个命令已提交、对象数为 0、资产未 ready、未生成持久回执。普通 Owner 读取 pending 对象返回 404 `PT404`。原生创建请求 `a3d23509-debc-4148-a927-26b180e2b138` 返回 HTTP 400，Storage 内部记录为 403 `AccessDenied`，`FindBucketById` 失败，SQLSTATE `42501`，原生消息为 `permission denied for schema storage`。上游在读取请求字节前用内部 `service_role` 查询 bucket 的大小和 MIME 限制。当前独立集群仅为有效调用角色 `authenticated` 配置了对象权限，内部角色缺少前置访问。

上传原键 `cb81b050-94dd-40eb-9d13-614e774dee3d`，claim 原键 `76449e78-19c3-4a67-904f-aaae3ed12f1c`，预分配的 Verifier 授权原键 `9120394b-4c85-4fee-a0ba-a106d5c8832e` 未执行。夹具为 392 字节，输入 SHA-256 为 `49a4c525ac23c1d23abfa80a05994bcdd931888da58888190989ce6f43d5466c`。该摘要由夹具和独立准备记录核对。原键查询 HTTP 200，独立 SQL 无已提交对象和持久回执的匹配证据。实际对象版本、字节回读、Seal、ready 和 Chrome 头像刷新均未获证据。后续写入已冻结，未生成新键或重发上传。

头像替换与移除、项目图片、中文和英文 PDF、PDF 替换及 CAS、历史引用、完整预览文件版本一致性、完整权限及原生 Safari 业务验收均为 **NOT_RUN**。已有合成与闭态 SQL 证据保留原适用范围。

运行终态为 `STOPPED_AND_CLEANED`。用量为受保护 HTTP 57/240、上传或引用入口 1/14、原生创建尝试 1/6、原生回读 0/32、原键查询 2/12（Worker 和内部 PostgREST 各一次）、独立 SQL 5/28、登录 3/4、Grant 2/4、Permit 1/6、短代次 1/1。云费 US$0。独立连接确认业务门、文件门、文本写入、公开读取和 Outbox 均关闭，活动运行、Grant、Permit、租约、代次、Session、刷新令牌、登录及连接、RPC 执行授权均归零。Worker、Safari 驱动、GoTrue、PostgREST、Storage 和 PostgreSQL 专用进程、监听、socket 及目录已退场。[正式回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r02/receipt.json) · [运行观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r02/observations.json)

本地预检现明确检查 Stock Storage 内部执行角色所需的最小 ACL，包含 bucket 元数据、版本锁及原生对象登记。当前真实阻断仍需审查并配齐内部角色的精确 ACL 与 RLS，再以独立环境验证初次和最终调用者校验、拒绝覆盖及原生版本回读。该检查是必要的开窗前置条件。r02 运行期间角色与 RLS 权限保持原配置。r01 与 r02 的正式历史保持原样，S4.9 暂未达到交付准入。

### Storage 内部执行角色修复

r02 后的候选将 Stock Storage 配置为 S4.9 专用内部角色 `ecv_s49_storage_service`。该角色禁止直接登录和绕过 RLS，只有隔离 Storage 登录可切换。它能读取并锁定指定私有 bucket 的必要列，也能为当前 create-only 请求登记新版本。登记仍要求绑定的对象路径、追踪 ID、Worker、两个有效会话、当前 Grant/Permit 及未消费的创建授权。两次原生调用者权限检查和私有字节读取继续使用实际普通用户或委托身份。内部角色可取得查询需要的行锁，实际 bucket 配置修改、归档更新及删除均无授权。[上游 Storage v1.98.0 上传路径](https://github.com/supabase/storage/blob/91f67257be5624d80e91bb133e6a786f4ceca903/src/storage/uploader.ts) · [PostgreSQL 行策略](https://www.postgresql.org/docs/17/sql-createpolicy.html)

`closed-grant-bootstrap-r13` 使用 PostgreSQL 17.12 和 Stock Storage 1.98.0，对实际候选 SQL 做了闭态回滚验证。用 Stock 查询形状核对私有 bucket 元数据、`FOR SHARE`、现有版本查询、`FOR UPDATE`、空归档语句与新版本 `INSERT … RETURNING`。普通调用者无法读取 bucket 设置。错误路径、错误追踪 ID、覆盖请求和已过期的 Worker 会话均无法登记对象。回滚后无原生对象、受保护 HTTP 或持久版本。独立退场核对内部角色的切换权、schema ACL、表 ACL 和策略执行权均已撤销。r02 的 PNG 状态仍为 `UNKNOWN`。[闭态回归回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r13/receipt.json)

最小真实补验使用下一次单独批准的新本机隔离环境。继续采用原预算及收尾合同，首先验证一个合法 PNG 的 create-only POST、原生版本回读、哈希、Seal、持久回执及 Chrome 刷新，再按剩余额度验证权限和其他文件能力。闭态回归只覆盖 SQL 角色和语句，正式原键仍须由实际 GoTrue、Users Worker 和 Storage HTTP 生成。

`closed-grant-bootstrap-r15` 额外核对了 PostgreSQL 原生登记日志。实际候选 RLS 在回滚夹具中发出 Storage 内部角色、请求追踪 ID、对象版本和事务号。独立查询确认该事务为 `aborted`，对象表为空，并核验新增策略执行权已撤销。正式观察器等待同一请求的调用者与内部执行角色日志匹配，再用一次独立只读查询核对已提交事务、对象版本、归属和 `xmin`。回归覆盖日志异步到达和错误角色、重复登记、对象未提交等拒绝情形。受保护 HTTP 和实际对象创建仍为 0。[原生登记回执](../../../example-cv-users/.runtime/s4-9/closed-grant-bootstrap-r15/receipt.json)

## 正式 r03 结果

`s49-private-assets-acceptance-r03` 绑定提交 `5de4d92659f37ce23abc32aed671c728a4ab9847`，复用 r13/r15 闭态证据与同一构建，另外核对三项绑定的合成浏览器预演及当前 SQL 摘要。新运行使用独立 PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、Storage 1.98.0 原生文件后端和实际 Users Worker。r01、r02 回执保持原样，r03 原始终态为 `STOPPED_AND_CLEANED`，原始 `nativePng` 用例为 `FAIL`。[正式回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r03/receipt.json) · [独立观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r03/observations.json)

- **原生创建及最小权限修复 PASS。** 独立 PostgreSQL 只读见证核对调用者 `authenticated` 与内部角色 `ecv_s49_storage_service` 的同请求证据，提交事务与对象 `xmin` 均为 `1012`。原生创建 HTTP 200，追踪 ID 为 `1b329004-2d89-4a67-9e45-6791f98732ce`，对象版本为 `38a4039f-ca8c-4cdb-a990-94092d03c0cd`，资产为 `d378da9d-6be0-4813-8395-f653246a920e`。
- **指定版本回读、字节、Verifier、Seal 和持久上传回执 PASS。** Verifier 以原生版本请求 `1ed3ea36-ed50-40ee-bc33-7f503ab8f242`，得到 HTTP 200、392 字节的 PNG。适配器核对字节 SHA-256，Seal 的上传原键 `2f950eb8-d7f0-4c45-92c1-9d6ae5f3b915` 查回 ready。claim 原键为 `315ccd78-3b20-443c-adc6-c7d1205e2093`，authorize-verify 原键为 `723cca01-9ec7-45a9-a1ce-45e285a4f317`。Owner 受保护回读为 HTTP 200、`no-store`，与原上传夹具逐字节一致，内容 SHA-256 为 `49a4c525ac23c1d23abfa80a05994bcdd931888da58888190989ce6f43d5466c`。
- **Owner 目录、pending 拒绝及 Chrome 初次头像显示 PASS。** Chrome 确认真实头像解码后，验收驱动才发送上传原键查询和独立 Owner 字节回读。头像引用原键 `ec711c61-e0ca-4bc2-b971-c6a20d656f81` 以同一身份对账，HTTP ready 与独立 PostgreSQL revision 1 一致。首次头像截图及刷新均在失败断言之后，未执行。已有真实截图为 Owner 目录。
- **验收驱动断言 FAIL。** 驱动从 `ready.verifier_sha256` 读取 Seal 证明摘要，却与文件内容 SHA-256 比较。运行期间未保留该断言的实际字段值和行号，原始 FAIL 保留。后续已在本地修正，使用 `s49_files.sha256` 核对内容，按原键、原生版本与 Verifier 租约独立重算 Seal 证明摘要。PNG、PDF 和上传原键对账采用相同区分。验证只覆盖修复后的本地回归，本轮一次正式运行机会已用，未启动 r04。
- **NOT_RUN。** 对象级跨站、匿名、错误路径或版本、重复 Permit、覆盖拒绝、隔离撤权及过期、已有连接上的新请求、头像替换和移除、项目 UUID 图片、双语 PDF、替换及 CAS、历史引用、完整预览、Safari 实际业务。本轮故障关闭前仅执行目录级匿名与错绑拒绝，二者通过。

实际用量为受保护 HTTP 88/240、操作入口 2/14、原生创建尝试 1/6、原生回读 3/32、原键查询 4/12（外层 Worker 与内部 PostgREST 各两次）、独立 SQL 观察 7/28、登录 3/4、Grant 2/4、Permit 1/6、短代次 1/1，云费 US$0。独立核对确认关闸、临时 ACL 和执行角色撤回，资格、Session、刷新令牌及连接归零，所有本轮专用进程、监听、socket 和目录已清理。GitHub、Cloudflare 写入均为 0，只读核对生产 Version 18 仍承接 100% 流量。S4.9 尚未达到交付准入。

### r03 后的验收驱动回归

Chrome 合成预演补跑正式验收使用的同一首个 PNG 驱动，覆盖真实页面文件选择、pending 拒绝、头像引用、上传原键、逐字节回读、独立数据库核对分支、页面刷新和刷新后图片显示。观察夹具用对象字节独立计算内容 SHA-256，并将 Seal 证明摘要单列，正式预检要求两项证据均通过。该预演使用构建后的 Users Worker 与真实 Chrome，Storage、PostgREST 和 PostgreSQL 观察响应均来自合成夹具。r03 原始结果及真实 Storage 证据保留。[Chrome 合成预演回执](../../../example-cv-users/.runtime/s4-9/development/first-png-full-driver-chrome/receipt.json)

下一次补验需单独批准。建议继续沿用 r03 的隔离、预算和退场合同，仅新建一个 PNG 夹具验证修复后的断言及 Chrome 刷新，随后优先完成对象级隔离、撤权、过期和已有连接的新请求。其余头像、项目、PDF 和 Safari 用例在同一次运行的剩余额度内执行。

授权复查脚本也已通过定向合成回归。构建后的 Users Worker 经本机 HTTPS 处理真实 SDK 会话和签名的合成 JWT。Bob 的会话过期与 Alice 的 Grant 撤销分别触发读写拒绝，Alice 在同一 TLS 连接上的读取由 200 变为 403。Unix socket 复现直接 RPC 的 403 和 `42501` 响应，核对两位 Owner 的原键、请求参数和拒绝证据。用例确认子预算可覆盖四次写入口、四次 SQL 观察及一次版本回读。认证和业务数据均为合成，本项只验证驱动和计数，r03 的真实撤权、会话过期与暖连接结果仍为 `NOT_RUN`。

## 集中批次 r04

r04（`e60366160cf0cde54411429ad011e1a275798d95`）真实 PNG 闭环与 Chrome 头像刷新均通过。392 字节回读与原件一致，内容 SHA-256 为 `49a4c525ac23c1d23abfa80a05994bcdd931888da58888190989ce6f43d5466c`，Seal 证明摘要独立核对。原生版本 `b12bdbfd-67b0-4e13-bcb1-cf58f49526d0`，创建事务与对象 xmin 均为 `1012`。Safari 18.6 读取并显示真实头像。[运行观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r04/observations.json)

跨站与匿名、错误原生路径及版本、错绑与重复 Permit 均被拒绝。Bob 会话过期时 Grant 仍有效，Alice Grant 撤销时会话仍有效。两组 Worker 与直接 RPC 读写均拒绝，直接 RPC SQLSTATE 为 `42501`。Alice 复用同一已读取头像的 TLS 连接后返回 403。独立 SQL 对象、操作、回执、版本及审计无变化。原生覆盖请求尚未实跑。受保护 HTTP 154、操作入口 9、原生创建 1、回读 9、原键查询 2、独立 SQL 12、登录 3、Grant 2、Permit 1、代次 1。独立关闸和资源退场通过。[r04 回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r04/receipt.json)

## 集中批次 r05

r05（`37fd78b42fec38cea7b5ec6457a5b78a01c9b54a`）专门验证两份不同字节和版本的 PDF。Chrome 通过真实私有下载取得中英文原件，分别校验附件响应、字节和 SHA-256 及独立 PostgreSQL 版本。Bob 和匿名下载被拒。中文 PDF 替换后刷新读取新版本，英文引用保持，陈旧 revision 返回 409，独立 SQL 确认无陈旧操作记录且旧版本、引用历史和审计保持。受保护 HTTP 164、入口 7、原生创建 3、回读 7、原键查询 0、独立 SQL 8、登录 3、Grant 2、Permit 3、代次 1。安全退场通过。[r05 回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r05/receipt.json) · [两个 PDF 与替换证据](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r05/observations.json)

## 集中批次 r06 及交付判定

r06（`513b5c80c3c5edeb49c9a26dd2609cc76812fd4c`）通过真实项目图片上传、指定项目 UUID 关联、Chrome 刷新和独立 PostgreSQL 对账。合成预存项目记录只在闭态准备。项目图片原生版本为 `cd2ee98c-a0c8-440c-b797-3d88005008ca`，引用 revision 2 与操作原键持久回执一致。项目方法 UUID 与 Bob 项目 UUID 均返回 HTTP 404，独立数据库确认没有相关写入。真实原生覆盖请求返回 HTTP 400 `AccessDenied`，同一对象的版本、Owner 和 xmin 前后完全一致。Safari 18.6 再次读取真实头像。[r06 观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r06/observations.json) · [项目图片截图](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r06/screenshots/chrome-real-project-image.png) · [Safari 读取截图](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r06/screenshots/safari-real-original-avatar.png)

r06 原始 `safariAvatar: FAIL` 和 `STOPPED_AND_CLEANED` 保留。当前用量 158 次时，可用于业务的额度剩 42 次，低于 Safari 替换、刷新、预览及移除路径预留的 50 次。驱动在首次替换之前停止，无相关写入口、无对象副作用、无未决提交。后续本地调整已将 Safari 生命周期安排在独立项目用例之前，预算不足时记录为未执行及对应原因。该调整仅经过本地检查，三个真实运行的历史状态不受影响。[r06 回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r06/receipt.json)

| 真实运行 | 受保护 HTTP | 操作入口 | 创建尝试 | 原生回读 | 原键查询 | 独立 SQL | 登录 | Grant | Permit | 代次 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| r04 | 154 | 9 | 1 | 9 | 2 | 12 | 3 | 2 | 1 | 1 |
| r05 | 164 | 7 | 3 | 7 | 0 | 8 | 3 | 2 | 3 | 1 |
| r06 | 158 | 6 | 3 | 8 | 2 | 10 | 3 | 2 | 2 | 1 |
| 累计 | 476 | 22 | 7 | 24 | 4 | 30 | 9 | 6 | 6 | 3 |

三次均通过独立关闸、资格撤回和资源退场。业务、文件、文本写入、公开读取及 Outbox 关闭，活动 Grant、Permit、租约、代次、Session、刷新令牌、临时角色访问及活动连接均归零。专用 PostgreSQL、GoTrue、PostgREST、Storage、Worker、浏览器驱动、监听、socket 和目录已退场。云费 US$0，GitHub 和 Cloudflare 写入均为 0。生产 Worker Version 18 仍承接 100% 流量。

当前尚未达到 `S4_9_LOCAL_STORAGE_ACCEPTANCE_PASS`、`S4_9_DELEGATED_USER_ACCEPTANCE_PASS` 或 `S4_9_READY_FOR_GITHUB_DELIVERY`。需补齐原生 Safari 头像替换、刷新、移除及历史回读、完整预览与文件引用版本的同链路证据。实际编辑项目文本后的图片关联及真实已保存私人预览尚未联动验证，本批保持 S4.7 文本门闭态，已有独立合成及闭态回归证据仍保留。三次集中授权均已使用，未启动额外真实环境。

### r06 后的 Safari 专项预演

原生 Safari 18.6 使用本地构建后的 Users Worker 和合成 Auth、文件及 SQL 观察夹具。文本绑定保持关闭，正式 `verifySafariAvatar` 驱动完成更换 48 像素头像、刷新、完整草稿预览核对、关闭预览后移除引用及旧原件回读。编辑器刷新后直接移除引用，少一次回到文件目录的导航。合成预演实测 Worker 和 Auth 为 32 次 HTTP，14 次文件适配器调用按真实传输链路换算后预计共 73 次受保护 HTTP。现为后续真实运行预留 90 次，再评估独立项目用例。该换算不计入 r04–r06 真实用量，r06 原始状态保留。[闭态文本配置的 Safari 合成回执](../../../example-cv-users/.runtime/s4-9/development/safari-lifecycle-optimized/receipt.json)

## 最终集中补验 r07–r08

r07 在干净候选 `30283fa78de657130d7c3a05d47f7001c0f772ea` 实跑一次，正式 main 为 `07cae5e1911482e217f86a69596242075e89dca6`。绑定了构建摘要 `4fd0bc1908180bc382b3c6ddb16ff3bda1e2d12d761c8de1998cb30af525f513`、验收驱动摘要 `1afe9ac4ceb03c84fd92055a736d4d7c101a63979579492495d5d4275beffb1d` 及逐文件 SQL 摘要。PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6 与 Storage 1.98.0 使用本轮专用资源。PostgREST 通过权限为 `0600` 的 Unix socket 加载 21 个候选 RPC，闭态核对通过。r01–r06 原始结论保留。[r07 回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/receipt.json)

| 真实用例 | 判定和范围 |
| --- | --- |
| Owner 目录、原生 PNG 创建、指定版本、Seal、原键回执、Chrome 刷新 | PASS。r07 使用重新创建的原生头像，Chrome 刷新后显示。 |
| Safari 18.6 头像生命周期 | PASS。读取原图，替换为 48 像素新图，刷新后进入完整当前草稿预览，返回编辑器移除引用，再刷新确认移除。原图仍经受保护 HTTP 200 逐字节回读。 |
| 头像引用、版本及历史 | PASS。独立 PostgreSQL 核对引用 revision 1、2、3 均有独立持久回执，依次指向原图、新图、空引用。两个原生对象仍在，均无归档和删除标记。 |
| 原生 Safari 退出及账户隔离 | PASS。GoTrue 退出返回 204，Alice 的旧凭据请求返回 401。将已由 GoTrue 签发且仍有效的 Bob 独立会话载入 Safari 后，目录、图片及待核对元数据均为空。 |
| 两个 PDF、中文 PDF 替换、CAS、项目图片原生 UUID 引用、对象权限和不可覆盖 | 继承 r04–r06 的真实 PASS。项目记录当时为闭态预存夹具。 |
| Dashboard 保存及排序项目文字、真实图片同时刷新、项目双语完整预览 | NOT_RUN。项目文本和真实图片缺少同一有效配置下的端到端证据。 |
| 已保存私人预览的文本和文件共同读取、跨标签页引用变化、重读和版本一致 | 真实 NOT_RUN。Chrome 合成回归已验证同会话第二个标签页改引用后，旧已保存预览立即去掉图片并提示重新读取。 |

原图 392 字节，原生版本 `26d34baa-ad18-4976-981e-246ac4ac91e6`，内容 SHA-256 为 `49a4c525ac23c1d23abfa80a05994bcdd931888da58888190989ce6f43d5466c`。新图 123 字节，原生版本 `aada4e79-8b1b-449b-a738-7a1185cfdb3a`，内容 SHA-256 为 `818dead57e41337914bc4e3397d848adf0b4123cd5f8e537cebd38eaf7f90ace`。两图均核对原件字节与独立数据库版本。五次文件业务入口均有 ready 回执，未决操作为 0。[运行观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/observations.json) · [Chrome 刷新](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/screenshots/chrome-real-first-png-refresh.png) · [Safari 替换](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/screenshots/safari-real-portrait-replaced.png) · [Safari 完整当前草稿预览](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/screenshots/safari-real-portrait-preview.png) · [Safari 移除并刷新](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r07/screenshots/safari-real-portrait-removed.png)

| 真实运行 | 受保护 HTTP | 操作入口 | 创建尝试 | 原生回读 | 原键查询 | 独立 SQL | 登录 | Grant | Permit | 代次 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| r07 | 211/420 | 5/18 | 2/6 | 12/48 | 2/16 | 7/36 | 3/4 | 2/4 | 2/6 | 1/1 |
| r07–r08 合计 | 211/840 | 5/36 | 2/12 | 12/96 | 2/32 | 7/72 | 3/8 | 2/8 | 2/12 | 1/2 |

r07 安全退场通过。独立连接确认各业务门、文本和文件写入、公开读取及 Outbox 关闭，Grant、Permit、租约、代次、Session、刷新令牌、临时登录及执行权限、连接均归零。专用进程、Unix socket、回环监听与临时目录已清理。云费 US$0，GitHub 和 Cloudflare 写入为 0。只读核对生产 Worker Version 18 仍承接 100% 流量。

本地变更 `8ac4081` 在同一工作区的文件引用变动时清除旧私人预览并中止正在进行的读取，`30283fa` 修正验收驱动在登录页尚未初始化时提交和 Safari 合成回归的页面定位。构建、TypeScript、变更文件的 ESLint 及文件与私人预览的 24 项定向测试均通过。复核了新增跨标签页消息的工作区范围、重新读取时的会话检查及差异中未修改候选 SQL。

**交付阻断。** S4.7 `resume_text_authorize` 的真实项目读写要求 `business_runtime.enabled`、`proof_verifier_ready` 和 `text_publication_runtime.write_enabled` 为真。S4.9 Owner、原生 Storage 及 Verifier 资格都要求三者为假。保存后的私人预览在正常请求链中依次读文件目录、读文本并确认资格、再次读文件目录。当前两份安全合同没有能让这条请求链完整执行的共同配置。单独分阶段读写仍无法验证用户刷新后的同屏匹配与私人预览重读。最小修复是为项目写入与私有预览设计逐项限定的兼容资格，复用现有 Owner、实时会话、Grant、Permit 和审计检查，继续关闭公开读取和 Outbox，再进行同链路实跑。r08 保持未启动。当前三项交付准入标记均未授予。

## r08 联合资格候选与正式运行

候选 SQL 08 增加默认关闭的兼容窗口。入口按 S4.9 原有 Owner、UID、SID、站点、Grant、短代次和真实 Session 核验资格，将授权范围绑定到 PostgreSQL 后端及当前事务。内部调用继续使用 S4.7 已有的项目保存、CAS、记录 ID、版本及持久回执。只允许写入 Projects，九个文本栏目及 Introduction 仅允许私人预览所需读取。文件准备、Permit、Storage RLS、Verifier 和 Seal 继续使用既有合同。关闸关闭原生运行并撤销兼容窗口，公开业务和 Outbox 无激活路径。项目读、整页双轮读取和受保护文件目录／读取合并了重复 RPC，文件字节返回前仍须重新验证当前资格。两轮分别核对文本与引用变化。[实际 SQL](../../../example-cv-users/supabase/candidates/s49/08-private-text-bridge-review.sql)

| 组合与验证 | 本地结果 |
| --- | --- |
| 全闭态 | 文本、文件及未获授权的 RPC 均拒绝 |
| 仅文本 | 原有 S4.7 项目读取和保存允许，文件请求拒绝 |
| 仅文件 | 合法 Owner 文件目录可读，联合文本入口拒绝 |
| 联合 | 项目保存、同键回执、九栏目及 Introduction 读取、文件目录和版本限定授权通过 |
| 异常 | 匿名、错误 Owner 或站点、过期及撤权后的读写、紧急关闸、未授权栏目和发布拒绝。独立核对上下文退场，并复核 Storage 原有错绑、错误路径及版本相关策略 |

矩阵在已绑定的 PostgreSQL 17.12 中回滚，受保护 HTTP 和原生对象创建均为 0。Chrome 与 Safari 18.6 的合成联合演练覆盖两次项目保存、图片关联与排序、当前及已保存私人预览和跨标签页引用失效。TypeScript、变更 ESLint、Build、263 项 Users 回归通过。独立审查指出的对账、拒绝写入及证据绑定问题已修复，复查通过。[回滚矩阵](../../../example-cv-users/.runtime/s4-9/closed-private-text-matrix-r08-bound/receipt.json) · [合成浏览器回执](../../../example-cv-users/.runtime/s4-9/development/r08-bound-joint-browser/receipt.json) · [独立复查回执](../../../example-cv-users/.runtime/s4-9/development/r08-independent-review/receipt.json)

正式 r08 在候选 `137acc49cfd0f99e58de2e468911bfe3b5f3e0e6` 上执行一次。全套 SQL 及构建摘要已绑定，24 个 PostgREST 函数成功加载，闭态探测返回 HTTP 403／SQLSTATE `42501`。两套合成 Owner 及专用 Worker 的真实会话建立。项目联动阶段在发出业务请求前触发 `S49_JOINT_RUN_BUDGET_UNAVAILABLE`。启动实际消耗 27 次 HTTP，模型按 26 次计算，加上自行预留的 4 次后总计划为 361 次，超过 360 次业务上限。运行终态为 `STOPPED_AND_CLEANED`，原始回执保留 `jointProjects: FAIL`。真实项目保存、图片联动、完整私人预览、联合权限回归和 r08 浏览器截图均为 `NOT_RUN`。对账结论为 `NO_EFFECT_DISPATCH`。[r08 原始回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r08/receipt.json) · [r08 观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r08/observations.json)

r08 实际消耗 HTTP 27/420、操作入口 0/18、创建 0/6、原生回读 0/48、原键查询 0/16、独立 SQL 7/36、登录 3/4、Grant 2/4、Permit 0/6、代次 1/1、显式项目保存 0/4，云费 US$0。独立连接确认兼容窗口、请求上下文、业务门、授权、登录、令牌和连接均关闭或归零。三个既有资格函数恢复原签名、函数体和 ACL。全部专用服务、进程、监听、socket 和临时目录已退场。GitHub 与 Cloudflare 写入为 0，生产 Version 18 仍承接 100% 流量。

本地预算修正使用实测启动 27 次，浏览器 283 次中扣除 6 次重叠启动。复查发现相同演练曾相差一次图片加载，需留出对应的 5 次受保护请求。权限尾段保留 Bob 在关闸前后的同一 Worker 读取，用独立 SQL 确认 Alice 退出后会话及刷新令牌失效，替代一次已验撤权会话的重复 HTTP 读回。权限尾段估算由 53 降至 51 次。修正后的业务及启动合计预计 355 次，另外留出 5 次浏览器波动和 60 次退场。边界回归覆盖额度不足及无效计数报告。本轮正式额度已消耗，修正后的判定仍须由后续另行批准的联合实跑核对。原有 r04–r07 的文件和浏览器证据仍适用。三个 S4.9 完成标识暂不授予。

S4.10 记录历史读取与恢复、S4.11 发布及私人分享应各自使用独立的能力资格，并复用资格撤销和紧急关闸的共同约束。Issue #84 保留至 S4.11-SHARE。

## r09 最终联合验收

正式运行 `s49-private-assets-acceptance-r09` 在干净提交 `87221a28e562fff018a6d7b50f91b3efca52fa49` 上完成。构建 SHA-256 为 `142a1d6c2400ed78ba8198ee2ea062450be4a71454bcc7b7e610382f820de8ff`，联合资格 SQL 08 的 SHA-256 为 `786cbb0a81a5e4381a24f6d0b4b7edd97ee72e9a9bef9db5a051b955a6273e3f`。PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、Storage 1.98.0 和 Users Worker 均使用本轮专用资源。闭态加载 24 个 RPC 后，真实文本探针返回 403 和 SQLSTATE `42501`。两位合成 Owner 的文本和文件用例在同一个联合窗口内执行。r09 终态为 `JOINT_NATIVE_RESULTS`，安全退场通过。备用 r10 未启动。[正式回执](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/receipt.json) · [独立数据库及 HTTP 观察](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/observations.json)

| 最终验收项 | 真实结果及证据 |
| --- | --- |
| Owner 目录、PNG、指定版本、实际字节、Verifier、Seal、持久回执 | PASS。r04–r07 的独立验收继续适用，r09 在联合资格下重新完成两次原生创建及 Verifier 回读。记录核对了 `authenticated` 调用角色、`ecv_s49_storage_service` 登记角色与同一原生请求的已提交事务。 |
| 头像替换、刷新、移除、旧对象回读 | PASS。保留 r07 Safari 18.6 完整生命周期，r09 再核对跨标签页移除及两份原生对象仍存在。 |
| 双语 PDF、中文替换、CAS、历史与审计 | PASS。沿用 r05 的独立真实授权链、双语下载与两个版本字节核验。r09 未重复 PDF 操作。 |
| 站点／匿名／版本隔离、Permit、原生不可覆盖 | PASS。r04、r06 证明对象及 Permit 隔离和原生覆盖拒绝，r09 定向覆盖联合资格下的跨站与匿名拒绝。 |
| A · Dashboard 项目文本与原生图片 | PASS。保存中文版及英文版、改名与排序两次提交后，项目 UUID `d7c3e211-f2f5-44ae-a403-239cf9775520` 保持一致。独立 PostgreSQL 核对文本 revision 1、2 的 UUID、内容、持久原键及摘要。图片引用 revision 1 保持，原生版本为 `1fc7e394-f438-4a0d-81c1-05d6d243def5`，392 字节，内容 SHA-256 为 `49a4c525ac23c1d23abfa80a05994bcdd931888da58888190989ce6f43d5466c`。 |
| B · 完整私人预览 | PASS。Chrome 验证当前草稿、中英文已保存私人草稿、跨标签页移除头像后旧预览清空及重读恢复。原生 Safari 18.6 验证中文已保存私人预览，再完成真实 GoTrue 退出并切换 Bob，文件目录和待核对数据均为空。独立数据库确认项目文本仍为 revision 2，三个引用依次为项目图片、头像、空头像，每次都有同版回执及审计。两个对象均可核对到各自原生版本。应用通过多次独立读取核对版本一致性。 |
| C · 联合资格安全 | PASS。Alice 读取本站 revision 2，Bob 读取本站 revision 0。匿名为 401，错绑工作区为 409，跨站原生文本为 403／`42501`，跨站图片为 404，未获准栏目写入为 403。Bob 的 Session 过期时 Grant 仍有效，Alice 撤 Grant 时 Session 仍有效。两个场景均拒绝新读和原生保存，暖连接复用后仍返回 403。紧急关闸在 Bob 会话与 Grant 仍有效时阻断新文本与文件请求。独立 SQL 的业务、版本、审计、对象及 Outbox 计数均无未经授权的变化。 |

预算按 Worker、GoTrue、PostgREST、Storage 实际链路累计。开窗前 27 次 HTTP，A 组 155 次，B 组 117 次，C 组 50 次，合计 349/600。业务与启动低于 500 次，预留的 100 次对账和退场 HTTP 全部保留。两次真实项目保存和两次原生拒绝探针计入显式项目保存预算。没有 UNKNOWN，也未发起额外原键查询。

| 次数 | 受保护 HTTP | 操作入口 | 创建尝试 | 原生回读 | 原键 | SQL 观察 | 登录 | Grant | Permit | 代次 | 项目保存入口 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| r09 / 本批累计 | 349/600 | 12/24 | 2/6 | 17/64 | 0/24 | 19/48 | 3/4 | 2/4 | 2/6 | 1/1 | 4/4 |
| r10 | 未启动 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

独立连接核对全局业务、文件、文本写入、公开读取及 Outbox 关闭。联合资格窗口、请求上下文、Grant、Permit、租约、代次、Session、刷新令牌、临时登录、RPC 授权和活动连接归零，原文本资格函数与 ACL 已恢复。GoTrue、PostgREST、Storage、PostgreSQL、Users Worker、浏览器驱动、专用 socket、监听及临时目录已退场。云费 US$0，GitHub 与 Cloudflare 写入均为 0。只读核对正式 main 为 `07cae5e1911482e217f86a69596242075e89dca6`，生产 Version 18 仍承接 100% 流量。

### r09 真实浏览器截图

- Chrome 项目改名、排序及刷新后 [项目文字与图片](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/chrome-r09-project-text-image-after-refresh.png)
- Chrome [当前草稿](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/chrome-r09-current-preview.png) 和 [英文已保存私人草稿](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/chrome-r09-saved-preview-en.png)
- Chrome 跨标签页移除头像后的 [旧预览失效](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/chrome-r09-saved-reference-changed.png) 与 [重新读取结果](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/chrome-r09-saved-preview-after-removal.png)
- 原生 Safari 18.6 [中文已保存私人草稿](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/screenshots/safari-r09-saved-preview-zh.png)

r01–r08 原始 PASS、FAIL、UNKNOWN、NOT_RUN 及安全退场记录保留。r08 仅完成启动与安全收尾。r09 补齐联合使用的缺口，复用历史文件功能验收。预算、暖连接取证及历史回执检查的修复只涉及测试驱动，未发现新的阻断性产品缺陷。

最终本地核对通过 TypeScript、改动文件 ESLint、Build 及 266 项 Users 回归，覆盖 S2 账户及 Session、S4.7 保存及回执、S4.8 私人预览和 S4.9 文件路径。真实运行后仅调整备用入口对历史 SQL 清单的校验，提交为 `330a54c`，独立复查无待处理项。产品源码、SQL、依赖锁和部署配置与 r09 一致。Vinext 重建生成新的 BUILD_ID，回归构建 SHA-256 为 `0f365dd7a2154cd611ae803c54832e6d5a374c1430fc3a6ca5a92679a15fe1c4`。r09 原始构建摘要及证据完整保留。[最终复查](../../../example-cv-users/.runtime/s4-9/development/r09-final-review/run.log) · [回归结果](../../../example-cv-users/.runtime/s4-9/development/r09-final-users.log) · [回执和截图校验清单](../../../example-cv-users/.runtime/s4-9/s49-private-assets-acceptance-r09/evidence.sha256)

当前判定

- `S4_9_LOCAL_STORAGE_ACCEPTANCE_PASS`
- `S4_9_DELEGATED_USER_ACCEPTANCE_PASS`
- `S4_9_READY_FOR_GITHUB_DELIVERY`

正式 GitHub 交付和 Cloudflare 上传待另行批准。Issue #84 继续纳入 S4.11-SHARE。

### UI Hotfix 02 · 本地文件与正式 Storage 后续范围

浏览器文件功能独立支持 PNG、JPEG/JPG 和静态 WebP，单张最多 10 MiB。静态 PDF 单个最多 20 MiB、最多 20 页。浏览器目录最多 64 个文件、累计 100 MiB 原始文件字节。图片还受 8,192 单边像素和 24,000,000 总像素限制，预览使用单独生成的有界缩略图。AVIF、HEIC/HEIF、SVG 和动态图片目前不在本地支持范围内。

正式 Storage 激活前，另行实现和验收 JPEG/JPG、静态 WebP 及现有 PNG 的服务端支持，并核定与本地容量相匹配的正式文件限制。验收覆盖上传、指定版本回读、准确 MIME、完整字节与 SHA-256、原生对象版本、权限隔离和资源安全。现有真实 PNG 64 KiB、静态 PDF 5 MiB、Verifier 及历史版本的验收证据继续适用。Issue #84 继续留待 S4.11-SHARE。
