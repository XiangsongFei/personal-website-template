# Users · 虚构企业 AI 独立试点

仅限独立的虚构测试空间。默认不绑定、不注册真实企业、不授予正式企业认证、不接触人才库。与原有 Node 和 mTLS 入口互斥。沿用 Users 的登录、工作空间标记、已签名模块与成员资格核对、原 /api/recruitment、reviewMaterial、MaterialPanel 和六任务校验。无新增域名、公开服务地址、外部数据库或长期 Node 主机。

## 开发端复现

在 example-cv-users 使用仓库锁定的 Node 24.22.1 和现有依赖。只有隔离 PG、合成身份与本地 workerd。测试提供方返回固定结构，浏览器使用本地回显模式，均不能用于评估模型质量。浏览器用现有 S5_PLAYWRIGHT_MODULE。

~~~sh
node scripts/trial/native.mjs plan
S5_PRODUCTION_BUILD=1 npm run build
npm run typecheck
node --test tests/native-trial.test.mjs tests/claims.test.mjs tests/editor-prompts.test.mjs tests/recruitment-provider.test.mjs tests/recruitment-material-workspace.test.mjs
node --test --test-concurrency=1 tests/recruitment/trial-native.mjs tests/recruitment/trial-browser.mjs tests/recruitment/material-workspace.mjs tests/recruitment/material-browser.mjs
~~~

## 唯一生产操作方 Mac

1. 先取得独立代码审查、准确 HEAD、必需 CI 与回退凭据。核实当前 Users 脚本、旧版本、现有命名空间、迁移历史、绑定、储存与调用余量，禁止新增采购。以下步骤不要求把操作方配置、真实标识或秘密发给开发端。
2. 将 native.example.json 复制到仓库外。只填名称、实际 durable_objects 和 migrations 投影，绝不放密钥。示例没有启用资格。plan.org 是固定虚构空间标识，永不设为真实企业 ID。owner 和可选 hr 仅用专用、没有真实企业成员关系的虚构测试账号。reviewer 必须是不同的现有有效 review 角色。三者分开。until 为 UTC Unix 毫秒。首次只允许 simulated。requests 是整个试点可用次数，cap 和 hold 为独立模拟总量与单次占用，示例不涉及真实费用。
3. 运行 node scripts/trial/native.mjs plan "$FILE"。只输出差量和摘要。支持既有 users-v1 与可选 PortfolioGrants，不混用 exports。保留旧绑定及每个原标签。按批准后的差量向同一个 Users 脚本追加一次 ECV_REVIEW_STATE 和 EnterpriseMaterialTrial 的 SQLite 迁移。不再追加已经存在的类。只由 Mac 操作。先保留 ECV_REVIEW_MODE 关闭，核旧路由和素材仍可用。核对命名空间，更新本地投影并再次 plan，appendMigrations 必须为空。不得在组织、角色、模式或预算变化时新建对象来重置次数。
4. 仅在专用范围设置已有 ECV_REVIEW_MODE 为 private-v1，ECV_REVIEW_ORGS 为单个 plan.org，ECV_REVIEW_TRIAL 为 plan 对象的紧凑 JSON 字符串。不得同时设 ECV_REVIEW_SERVICE、ECV_REVIEW_TRANSPORT 或 ECV_REVIEW_ORIGIN。委托仍未生效，须完成以下审核。使用现有 9 和 11 阶段，邀请草稿另需 10。不要为此扩大正式招聘开放范围。

## 独立审核

仅限模拟的独立测试审核资格见 [SIMULATED-REVIEW.md](SIMULATED-REVIEW.md)。该选项另行启用，不能用于 provider。下文为原有正式审核路径。

不要调用旧 company.mjs 的 create、submit 或 jobs 来做此试点。它们与原生测试审核不是同一流程。此方案不会创建、提交或批准数据库里的真实企业。服务只允许名单内的独立账号操作虚构任务。企业状态始终 certified=false。普通企业不出现原生入口。

用户在操作端本地文件的顶层设置 origin 为 https://admin.example-cv.com，并在确认本次操作范围后设置 operatorConfirmed 为 true。命令只由 Mac 在获准情况下执行。每次打开新浏览器，使用相应角色本人登录，不使用命令行密码。状态回读的摘要必须与本地方案一致。各状态转换都要求新的版本和显式确认。

~~~sh
node scripts/trial/native.mjs status "$FILE"
node scripts/trial/native.mjs submit "$FILE" "submit@$VERSION@$STAMP"
node scripts/trial/native.mjs status "$FILE"
node scripts/trial/native.mjs grant "$FILE" "grant@$VERSION@$STAMP"
~~~

第一对为申请人，第二对为独立审核人。每次 status 后取当次 version 和 stamp。审核人先核对仅限虚构素材、独立身份和批准的模拟额度。可改用 decline 拒绝申请。已生效的试点用 stop 停用。每个变更都重新读状态，版本不符须停止核对，不能重复批准或复用旧票。审核人不能读取私稿。授权状态只写入独立 Durable Object，没有企业认证、发信、联系人交换、真实计量或正式岗位写入。

获准的专用身份从原 /dashboard/enterprise 进入标为虚构的测试区。两份预设虚构岗位和一份服务器内置履历，使用原岗位助手和资料助手。仅在补充原文中输入虚构要求，不粘贴真实资料。生成后核对出处，编辑，保存，人工勾选确认，采用到私稿，刷新，撤销。重新审核后进入新的草稿范围。历史记录保留，不会自动带到另一身份。不要把模拟回显看成模型效果。

## 预算与关停

保留第三批开账 32 次、3544528000 纳美元，不改写旧台账。真实调用默认无额度。模拟模式没有任何外部模型请求。单笔按请求预占，成功、超时、失败、校验拒绝或已派发后的撤权都不自动释放。未知结果禁止用新请求号盲重试。审核状态只显示汇总。不要把估价当成账单。仅能由另行获准的操作方对账。

将来如果有额外预算和独立实调授权，先停用上一方案、冻结其他执行端并核实最新实际账目。历史基线不一致则停止。经确认才配置 provider、项目原有受支持的 rate 和独立 funding。rate 包括 model、priceId、整数纳美元每 token 的 inputRate、outputRate，以及 maxInput、maxOutput。hold 至少覆盖最大输入输出费用。funding 必须有独立批准票 UUID ticket、exclusive=true、verifiedPrices=true、openingCalls=32、openingHeld=3544528000 和明确获批的累计 approvedTotal。cap 不超过累计上限减去历史占用，requests 不超过 68。无新增金额不允许运行。单独配置 ECV_TRIAL_PROVIDER 等于该批准票，以及仅限企业的 ECV_TRIAL_ENTERPRISE_KEY 秘密绑定，不读取个人 AI 配置。不得将秘密写入文件。真实模型资格、实际价格、开销与批准由 Mac 另核，云端不查询。变更模式须重新独立申请、审核。首次使用后该模式的预算条件锁定，不可通过改配置重置或释放。

回退优先由审核人 stop，核实测试区已关闭，移除 ECV_TRIAL_PROVIDER 与模型凭据，关闭 ECV_REVIEW_MODE，保留名单隔离和原有存储。授权过期则直接关态核对。不要删除类或恢复旧账本。若迁移后必须换回旧应用代码，不跨类生命周期回选旧版本。先用原 c647c0b3 与当前生产形态本地 dist 生成同命名空间的关闭态兼容入口。使用迁移后的绑定历史，不重复应用差量。

~~~sh
node scripts/trial/fallback.mjs "$FILE" "$PRIOR_DIST" dist "$KIT"
(cd "$KIT" && shasum -a 256 -c SHA256SUMS)
TRIAL_COMPAT="$KIT" node --test tests/recruitment/trial-fallback.mjs
~~~

兼容入口 server/rollback.js 以不重新打包模式复用旧应用与原导出，保留静态资源、全部其他配置和既有类。新类仅返回 404。兼容包中的 JSON 只是片段。旧应用本身没有测试账号隔离，请先停用相关测试身份。已知历史或目标与输入不匹配时停止。恢复时先查明账本和撤销记录仍完整，再核同一身份、同一命名空间以及当前授权。不能确定时保持关闭。

参考 [Durable Object SQLite](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)、[迁移历史](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/) 与 [回退限制](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)。

## Rev300 · 已安装五类的只读核对

请只在本机使用脱敏投影，不传输配置原件或任何密钥。只读入口在解析计划、登录和任何操作前返回。它不打开浏览器、不联网、不生成新绑定。运行前将两个文件分别从已审历史和本机当前观测生成，不能从待查清单推定批准标签。

- approved.json 只含 name、galleryTag、trialTag 和 companyTags。companyTags 为按已批准安装顺序排列的标签数组，两类同一迁移时一个标签，分开时两个。原恢复标签固定 users-v1。不要猜测实际标签或用示例代替。
- observed.json 只含 name、tag、durable_objects、migrations。tag 为原试点标签。保留两份列表的顺序，不能将缺少的对象手工补齐或排序。只有 RecoveryState、PortfolioGrants、EnterpriseMaterialTrial、CompanySite、CompanyAddress 五个本地 SQLite 类和原五个绑定完全匹配才返回。额外类如 PersonalGuideMeter 需另行核对，不能从投影去掉。
- 同一独立参考也用于原有 plan 及经授权的本机审批工具。导出函数采用 migration(observed, approved)。五类场景缺少第二个参数时失败关闭。未配置参考的旧一至三类保留原追加路径，不得将五类实际部署当成旧路径处理。

~~~sh
ECV_TRIAL_HISTORY_PIN=approved.json node scripts/trial/native.mjs inspect-history observed.json
~~~

预期 preserve 顺序和上述五类一致，append 与 bind 为零，activation 与 remote 均为 false。非零退出即停止，需重新核对历史来源。此清单不证明实际命名空间 ID、运行版本、云端绑定、审批或服务可用性。不得使用旧三类 fallback 覆盖现有五类版本。回退核对工具即可，保留已安装的存储和历史，不新增迁移。
