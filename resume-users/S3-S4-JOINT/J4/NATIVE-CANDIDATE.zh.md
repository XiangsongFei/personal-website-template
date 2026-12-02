# J4 私有文件、原生 Storage 与隔离字节恢复候选

盘点入口为 `example-cv-users/scripts/j3-j4/bind.mjs --inspect J4 <run-id> <playwright-module>`。J4 使用独立运行 ID、源码、Worker、工具版本、SQL、专用目录、socket、端口、合成身份及预算。Worker 工件由入口从干净 HEAD 的 Git 快照在本机新建并逐文件校验。正式 Storage 和 Hosted 运行均为 `NOT_RUN`。

## 实际文件合同

| 对象 | Version 38 浏览器本地文件体验 | 当前真实 Storage 候选 |
| --- | --- | --- |
| 头像／项目图片 | PNG、JPEG/JPG、静态 WebP、静态 HEIC/HEIF。单张最多 10 MiB、8,192 单边、2,400 万像素；缩略图另有限额 | **仅 PNG，最多 65,536 字节**。验证 MIME、完整格式、长度、SHA-256、指定原生版本、Verifier 和 Seal |
| 中／英文 PDF | 各自选择，静态 PDF 最多 20 MiB、20 页；本地文件目录最大 64 件、累计 100 MiB | **静态 PDF，最多 5 MiB**。双语分别固定版本，拒绝损坏、加密及含禁止内容的 PDF |
| JPEG、WebP、HEIC/HEIF | 浏览器本地可选，格式处理失败显示明确错误 | 真实选择器与入口均不允许。扩展原生格式须一起更新 Worker、SQL/元数据、对象路径、Verifier、回读及历史绑定 |
| 删除 | 本机文件和引用独立处理 | 测移除当前引用及历史保全；物理删除、公开附件、签名链接闭态 |

离线资产前缀帮助函数包含 JPEG 和 WebP，但实际私有上传和指定版本验证使用原生合同的共同 MIME 映射。本轮保持格式与上限。

## 继承和差额

继承 S3.5/S4.9 已通过且适用的 PNG、项目 UUID、中文及英文 PDF、引用替换、CAS、原键、原生回读和 Chrome/Safari 证据。r09 的项目图及私人预览联合证据仍绑定原工件。J3 改动仅影响输入事件，Storage、Verifier、业务 SQL 均沿用原合同。S3.5/S3.8 严格 Hosted 归因尚缺，`HOSTED_GATE_2_NO_GO` 和 `FORMAL_DOWNLOAD_BLOCKED` 保留。

## 真实候选顺序

1. 在全新本机目标安装冻结联合 29 份 SQL。使用 PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、Stock Storage 1.98.0 文件后端和实际 Users Worker。开闸前核对身份、闭态角色、schema cache、两位 Owner 和单独 Storage Worker 资格。
2. 以头像 PNG、项目 PNG、中／英文静态 PDF 开始。分别记录上传／引用原键、Permit、原生版本和 Seal。通过 create-only、独立指定版本回读和 SHA-256 验证真实字节。校验 MIME、大小、损坏输入及不支持格式均无成功副作用。
3. 替换头像和中文 PDF，随后移除当前引用。验证旧版本未物理删除，历史版本保持。两标签页核对 CAS、暖缓存、错绑工作区、旧 JWT、撤权、过期、跨租户、匿名、Permit 重用、错误路径和版本。项目文本实际修改与关联图片以稳定 UUID 匹配；实读私人预览核对文字及文件版本一致。
4. 出现 UNKNOWN 则冻结新写。按对应原操作、UID/SID、site、原键、摘要和原生版本对账，独立核对对象及持久回执。零自动重派。
5. 源端闭态及无在途操作后记录一致点。最多一次 64 MiB PostgreSQL custom dump，另有一份最多 32 MiB 的合成 Storage 文件版本清单与字节集。源靶独立关闭后建立不同指纹恢复靶。校验 staging，单事务恢复。仅用新发放最小资格执行指定原生版本回读，验证原 MIME、长度、SHA-256、历史引用及旧凭据拒绝。独立确认双靶安全关闭。
6. Chrome 和原生 Safari 保留头像、项目图、双语 PDF 与相关预览的实际请求证据和截图。人工文件选择只使用合成文件和本机入口。

## 预算和准入

六次合法上传用于四件初始文件、头像与中文 PDF 替换。另预留一次对应覆盖拒绝的原生尝试。准备、claim、原生 GET/POST、Verifier 授权与 Seal SQL、回执与拒绝按实际层计量。私人预览采用 S4.9 批量私有读取，两轮和资格 HEAD 分开计算。正常／启动 **3,501**、独立退场／对账 **362**、总上限 **3,863** 次计量请求，其中恢复浏览器预留 320 次静态请求。其余 SQL、原键、两层写入、登录、Grant、Permit、代次及双靶时间窗口见 manifest。

J4 源靶已在新建闭态 PostgreSQL 17.12 完成 29 项冻结安装并验证原生 Storage 1.98.0 的闭态启动。安装、闭态目录检查与安全退场分别计量，实际使用 88 次安装或观察 SQL、1 次健康请求和 3 次退场 SQL。实际应用账号、站点、Grant、bucket 及对象为 0。测试入口为 `tests/j4-source-foundation.test.mjs`，启用 `J4_TEST_CLOSED_FOUNDATION=1` 后使用固定回环端口。源端应用身份发放与六个文件版本的原生写入链已完成定向合成预演。

J4 源端身份预演通过实际 Users Worker、GoTrue 2.198.0 和 PostgREST 16.6。两位合成 Owner 与一位委托 Worker 登录，实际创建两个独立站点并发放两个短时 Grant。建站请求键和签发证明键在派发前写入私有记录。独立 PostgreSQL 回读核对两组 UID、SID、站点、Grant、原回执及审计，并确认两次建站、两次证明注册和两次签发的事务均已提交。临时授权依照当前冻结文本兼容版本叠加，完成后恢复原函数和执行权限。源端业务、文件、公众读和 Outbox 总门始终闭态。该预演入口为 `tests/j4-source-qualification.test.mjs`，启用 `J4_TEST_SOURCE_QUALIFICATION=1` 时只运行本机合成身份与站点测试。

启用 `J4_TEST_SOURCE_FILES=1` 时，通过实际 Users Worker、Stock Storage 1.98.0 文件后端和 Verifier 完成六个合成文件版本。包括头像、项目图、中英 PDF，以及替换头像和中文 PDF。项目 UUID 由闭态夹具准备。每件都独立核对上传原键、已提交的原生登记事务、固定版本字节、MIME、SHA-256、Verifier 和 Seal，并检查 pending 与跨站拒绝。六个合法引用命令各有独立回执。另验证陈旧 revision 409、错站项目 404、旧头像和旧中文 PDF 仍可读、英文 PDF 引用保持。模拟丢弃头像移除响应后，按原键和独立 SQL 确认 revision 7、空引用，底层对象保留。关闭期间确认文件运行窗口、Grant、Permit、租约、代次、Session、刷新令牌、临时 ACL、临时角色和连接归零。

首轮扩展预演在项目图 claim 后遇到会话核验误用建站计数，原键无法确认成功，保留 `UNKNOWN` 和安全退场证据。修复后，建站仍受原子预算限制，后续会话核验计入正常文件预算和原键对账保留额度。本次通过的扩展预演实际消耗正常 318 次 HTTP 和 147 次 SQL，另用退场 5 次 HTTP 和 15 次 SQL。独立确认运行已关闭、无残余客户端后，从同一源库生成一份 906,285 字节的 PostgreSQL custom dump，核对 staging 的 SHA-256。复制同次真实写入的六个文件版本，共 3,748 字节，保留 MIME、扩展属性和版本；备份前后独立核对六条对象登记和七条引用历史一致。备份及临时目录已清理。通过 `J4_TEST_SOURCE_RESTORE=1` 可把同次上传生成的备份接入独立恢复靶。

同源联合合成预演在源靶完整退场后，重新安装第二个独立 PostgreSQL cluster 的冻结 29 项基础候选。经摘要核对执行一次单事务 `pg_restore`，六个原生对象版本、原键、登记和七条引用历史一致。关闭旧 Storage 服务资格后，恢复服务复用并校验已准备的 Stock Storage 文件，另发放只读窗口、短期合成 Grant 和新的 GoTrue Session。真实 Users Worker、PostgREST 和 Stock Storage 逐件回读六个固定版本，核对 3,748 字节、MIME、SHA-256 和原生策略日志。旧 JWT 401、跨站与写入口 404、仍有效的会话在独立撤销 Grant 后 403。移除头像的 revision 7 仍为空引用，历史对象仍可读。针对完整归档中旧原生策略与撤销后的旧函数权限冲突，恢复窗只改变旧读策略的适用角色，退出时还原角色配置并保留旧函数权限撤销；原生对象与迁移台账未变化。恢复后独立核验短期权限、角色、Session、刷新令牌、连接与监听全部退场。首次遇到的空租户目录、Stock 副本冲突以及旧策略 42501 原始失败均保留。设置 `J4_TEST_RESTORE_BROWSER_EVIDENCE` 和 `J4_TEST_RESTORE_PLAYWRIGHT` 后，Chrome 158 和原生 Safari 18.6 在同一恢复运行接入实际 Users Worker。每款浏览器完成三次目录读取和六次固定版本回读。通过实际图片查看及私有下载按钮核对两份头像、项目图和三份 PDF。Chrome 下载流与 Safari 下载 Blob 均匹配归档字节摘要，包括已被中文 V2 替换的 V1。刷新保持头像无引用、项目图和两份当前 PDF 引用，Bob 的目录为空，上传与修改控件保持禁用。每个浏览器的请求列表、原生版本证明和截图均保留在专用私有证据目录。Safari 取证止于浏览器下载 Blob。

设置 `J4_TEST_SOURCE_PREVIEW=1` 可将源端项目夹具换成通过实际 Users Worker 和冻结 S4.9 文本桥的写入。Alice 与 Bob 各保存一个独立项目，Alice 再改名并添加和重排项目。三笔写入分别按原键、摘要、原 Session、basis 和归档前独立 SQL 核验。源端两次私人预览均核对十栏目、两轮文本、单独 HEAD 资格与前后文件目录。项目文本从 revision 1 到 2 时，文件目录从 revision 2 到 6，项目图片的固定版本和 UUID 保持不变。跨租户回执拒绝和错绑 scope 拒绝已验证。Chrome 和原生 Safari 通过可信按键编辑本地英文标题，当前草稿显示本地标题，已保存私人预览显示原英文标题，两处均读取同一固定原生图片版本。返回编辑器时未保存文本保留，浏览器只发 GET/HEAD。独立确认文本窗口、临时上下文与 RPC 权限归零。首轮浏览器预演的图片替代文本断言错误保留原记录，修正断言后两款浏览器通过。

当前工件通过两位合成 Owner 的真实 Worker 回放，验证项目文本原键、稳定 UUID 和两次预览批量 RPC。每次业务窗口上限 18 分钟，并受 Session、Grant、代次和 Storage 原生窗口最早到期时间约束。两个靶各有 15 分钟独立安全窗口，合计 29 次闭态变更计数。

盘点已冻结。原 S4.9 正式执行入口仅支持其历史项目标签。本地对 Stock Storage 1.98.0 的真实 `TenantLocation` 与 `FileBackend` 模块执行合成 PNG 及中英文静态 PDF 的复制与回读，核对目录、版本、字节、MIME 及错误版本拒绝，再经当前格式验证器检查 PNG 解码和静态 PDF 结构。该测试只使用专用目录及文件模块。联合执行前需补齐新入口的资格绑定、恢复后资格与故障退场预演。源靶和恢复靶已分别绑定闭态 Auth 派生 SQL、数据目录和 Unix socket。备份对账查询独立核验固定数据库指纹、两站、关闭的授权、原始上传回执、对象版本，以及文件引用和移除历史。只在源库验证原生对象事务已提交。恢复库要求不同的系统指纹，逐项核对源版元数据，并交由文件模块核验原始字节。对账逻辑的合成矩阵已覆盖孤立对象、未完成资产、版本漂移、缺审计和同集群拒绝。现有首次开闸入口要求对象目录为空，恢复靶会保留对象和已关闭的历史运行记录。新增恢复读取候选以两份已核对的目录和恢复目录的字节见证为输入，在恢复库独占 socket 和指纹核验后安装最多 120 秒的 SELECT 策略。每个通过校验的对象绑定读取票据、站点、SHA-256、登记记录和原生版本。每次 HTTP 读取采用独立的追踪 ID，票据只在服务端传递。读取限制为 Stock Storage 私有 GET，路径必须显式带正确的 versionId。每次读取都核对新 Owner Session、Grant、签发证明、短代次、站点成员关系和业务闭态。旧上传 Session、Permit 和源 XID 保留为历史见证。

一次性 PostgreSQL 源靶已生成实际 pg_dump，经长度及 SHA-256 核对后单事务 pg_restore 到不同指纹的恢复靶。两靶只监听自己的 Unix socket，独立目录核对通过。恢复后的合成目录已核验正向读取、旧 SID、跨站、匿名、错误路径或版本、错误角色、过期、同连接撤权及关闭后的拒绝。关闭窗口撤销本次两条 Grant 和代次，撤回特定列读取权，删除临时策略、函数和票据，并以独立只读查询回查。原生文件模块已重新核验恢复目录中 PNG 与中英文 PDF 的字节及版本。恢复读取已接到实际 Users Worker 的内容路由。候选使用新 Session 复核身份，独立关联 Stock Storage HTTP 和 PostgreSQL 策略日志，并在返回前校验版本、长度及 SHA-256。使用 Worker 工件、合成 Auth 和本机 HTTP 服务的预演中，4 MiB 响应暴露了等待响应结束日志时未消费响应体的问题。已调整为在服务端限量读取并验证字节，再核验日志后返回。复验验证了同一对象重复读取使用不同追踪 ID，以及旧 Session、跨站、匿名、写入口、撤权、伪造见证和错误字节拒绝。关闭时覆盖在途读取取消。恢复目录使用专用 PostgREST RPC 读取。它在每次查询时重核 Owner、SID、Grant、站点和闭态，从恢复库投影显示名、项目 UUID、引用和 revision。只读能力显式禁用上传与引用修改。合成浏览器入口核验头像、项目图、双语 PDF、刷新、账号隔离和撤权。Chrome 158 与原生 Safari 18.6 各经实际 Users Worker 完成 4 次目录读取及 5 次受保护内容读取，核对两份 PDF 的字节长度和 SHA-256，并检查上传、选择引用及移除引用控件均禁用。Chrome 核验真实浏览器下载流，Safari 核验下载按钮生成的 Blob，系统落盘不在这次合成预演范围。独立合成恢复库已完成 GoTrue 2.198.0 两个 Owner 的新 Session 和 PostgREST 16.6 Unix socket 联调。检查实际 PostgreSQL 登录角色、有效角色及 Session 归属，真实退出后拒绝旧 Session，另一 Owner 仍可读取。退场以独立 SQL 确认 Session、刷新令牌、临时登录角色和连接归零，并核对 PostgREST 停止后遗留的 socket 归属再移除。合成联调已把完整 j4_restored_catalog()、GoTrue、PostgREST、Stock Storage 1.98.0 和实际 Users Worker 接到同一恢复靶。恢复靶继承已经提交的四个样本登记与固定文件版本，Worker 读回头像、项目图及中英文 PDF 与归档字节一致，逐请求归因到原生 HTTP 和 PostgreSQL 策略记录。启动和退场均独立核对 Storage 迁移台账及对象登记摘要。 源靶退场撤销历史 Storage 服务角色，因此恢复靶另用一次性角色读取指定私有 bucket 的最小元数据。该角色没有对象读写权，文件字节仍经 Owner 身份和恢复 RLS 核验。关闭后独立确认临时角色、策略和 ACL 撤回。同一恢复靶上的 Chrome 与原生 Safari 各完成 3 次目录读取及 5 次原生文件读取，头像、项目图、刷新和账号切换均通过。两份 PDF 的 Chrome 下载流及 Safari 下载 Blob 与同一原生版本的 SHA-256 一致。Alice 退出后旧 SID 被拒绝，Bob 的 Session 保持有效但在独立撤销 Grant 后被拒绝。样本登记由合成夹具准备，正式上传、Verifier、Seal 和原键链仍由后续独立授权的候选运行取证。正式受保护回读仍为 NOT_RUN。定向联调入口为 `tests/j4-restore-identity.test.mjs`，设置 `J4_TEST_RESTORE_STORAGE=1` 使用原生 Storage，并在专用证据目录及 Playwright 已绑定时执行两款浏览器。原生联调占用固定回环端口，单独于模拟 HTTP 传输测试运行。J2-C2 完整业务恢复仍为 `NOT_RUN`，它另需历史、发布、分享、Outbox 与 AI 各阶段的统一一致点与恢复证据。

[S4.9 真实 Storage 报告](../../S4/S4.9/ISOLATED-ACCEPTANCE.zh.md) · [J2-C1 基础恢复](../J2/J2-C1-REAL-ACCEPTANCE.zh.md) · [J3 候选](../J3/NATIVE-CANDIDATE.zh.md)

## Goal A 正式入口与独立审批

原已停止的候选继续保留。Goal A 的盘点生成新的私有候选。候选摘要同时绑定运行 ID、三位合成账号的邮箱及用户 UUID、源端登记 UUID、两个站点原键、发放证明键、六条上传键、九条引用操作键、三条项目保存键和两位恢复 Owner 的 Grant／证明键。GoTrue 独立签发 Session，执行器在操作前绑定实际返回的 SID；恢复 Session 必须不同于源 Session。

盘点继续使用 `scripts/j3-j4/bind.mjs --inspect J4 <run-id> <playwright-module>`。候选和独立批准应分别保存在本机 `.runtime/s3-s4-joint/J4/<run-id>/candidate.json` 与 `approval.json`，目录和文件限当前用户访问。批准须在新候选交付后另行取得，包含独立有效期、候选 binding SHA-256 与完整固定输入摘要。执行入口为 `scripts/j4/run.mjs --execute <run-id> <approval-sha256>`。正式回执通过独占创建消费一次批准，已有回执立即拒绝。预检重新读回完整源码和工件清单、工具、配置、锁文件、运行闭包、浏览器、源靶和恢复靶、端口、SQL 顺序及专用下载目录。

原生序列与开发预演复用同一源端／同源归档／独立恢复链。运行 ID 和所有原键来自正式绑定输入。原生源端和恢复端各自执行独立闭态退出。正常阶段有时间和请求计数限制；开始对账后各层计数切到独立安全额度。归档只在源文件权限和服务关闭后，以当次已落盘的六个版本和实际数据库持久回执为输入。只有源靶退场后才允许创建恢复靶。对账和退场期间禁止重放未知写入。

正式 Safari 在预先配置的空私有目录保存测试 PDF。同一个真实按钮点击分别采集浏览器 Blob 和独立读取的磁盘文件，按归档的版本、长度、SHA-256 核对，两条证据分开记录。系统路径未通过预检时不消费正式批准。开发预演可继续只做 Blob 取证，并报告系统落盘缺口。

正式 PASS 由执行器独立检查两位 Owner、六条原键及版本、七次引用修订及原键、同键重放、CAS、跨租户、双方浏览器、字节归档、Session 更换、撤权、过期、Safari 两类下载和退场记录。历史预演和合成测试的状态不替代正式回执。
