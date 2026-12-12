# B2 事务实施交接

本目录建立在 #193 上，不引用 P 目标。[安装和撤回清单](transaction-candidate.json) 是供审批的事务边界和五份输入摘要，不能载入数据库。五份评阅源各自包含强制失败与回滚，原样保留。禁止拼接、移除保护或把片段当作迁移。**尚无可执行的联合安装、启用和撤权版本**。实际目标身份、低权限观察、独立闭态读回和第三次插入中止的见证手段须与这三项一起审核。不得沿用普通 PG 的假 Ref 或临时改写 Phase 1。

## 采集入口

由获准观察人通过独立只读连接在 Phase 1 闭态基线、联合安装提交后、停写后及临时权限撤回后分别为 privileges.sql 绑定观察角色名。保留逐角色成员关系、函数属主和执行权、开关列写权、回执列权限及原生连接数的实际差异。NULL 表示缺失或不可判定，不能判为拒绝。此表不替代五份评阅源要求的完整闭态检查。

先核准两个独立空目标的来源证明、数据可见性和连接记录。每组按 #193 原有时序执行。独立观察人用已授权只读连接在提交或回滚结束后调用 `observeSite(reader, uid, sid)`，输入两个原始 UUID 只在内存传递。每站先正常保存中英文 Introduction。查询返回原站、该会话、修订序列与当前双语正文摘要、三张表和发布状态。在生成初态前另核实只经 Stage 39 初始化和无导入。缺失行、权限异常、无法证明 RLS 完整可见或撤权后看不到原会话关联均须阻断。不能以空表、重建站点或前次快照替代。历史摘要覆盖个人介绍和附加文本修订。

使用同一独立批次根目录，sameKey、sameSlug 两子目录各放以下四个脱敏 JSON。两组各自先判定实际提交胜者，再用同一对应关系标记此前初态。UUID 标签按 UTF-8 小写规范串 SHA-256 取小写 hex，合成 requestId 保留原键。连接标签稳定关联实际连接起始时刻和进程，事务归因附原件。不得保存令牌或传入真实用户信息。

|文件|提供方与字段|
|---|---|
|service.json|应用实际请求 request、同名竞争 competingRequest、initialStatus、ready、first 和 second 原请求与应答、retry 的原键回读及冲突记录、stop 的 status/fresh/existing。原字段见 [比较器](../staging-activation-observations.mjs)。|
|native.json|原生独立记录 winner、loser、rollback、stop、exit 各自的 writer/reader 配对，overlap 的 otherWriter、concurrent 和 committedActivations，committedAfterRetry，rollback.attempt 来自实际中止证据。不可用最终行数推断事务重叠或插入顺序。|
|snapshots.json|before、after、afterStop、afterExit 各含 winner 和 loser 两份独立 observeSite 结果。afterRollback.loser 必须重新读取。|
|operator.json|管理标签 connections 包含 installer、stopOperator、catalogReviewer 三个不同标签。释放临时观察权限之前，由 exitObserver 从新连接独立读回 phaseOne、stagingClosed 及 reconciliation（原五元组及结果、变更会话、变更指纹、败方的实际结果），同时取得双站快照写入 snapshots.json 的 afterExit。确认读回完整后才释放临时权限并断连。释放后由 catalogReviewer 仅复核最终权限目录差异，不承担业务读回。|

从应用目录调用 `node tests/s3/b2-implementation/collect.mjs <独立脱敏原件目录>`。只拼接采集文件并调用原 compareActivation，无数据库驱动、无默认目录、无写入或验收授权。缺件立即失败，冲突、超时或未知不可填为预期。核对来源和权限释放仍由独立观察人负责。

## Staging 创建前决定

保留 Example CV S3 Testing 内一个 example-cv-goal-c-staging、Singapore Micro，最长 24 小时，计算税前 0.34 美元、总额含税 1 美元。开窗前确认绝对退场截止、Dashboard 删除兜底、原免费额度、无流量回退版本和独立审批。#184 合成配置不可部署。#188 的 composeClosedRuntime 仅返回禁用的描述，当前没有真实调度器。以下是必须交付的接线差额。

- Worker example-cv-users-staging 需要独立 Access 入口、独立账户与恢复命名空间回读、三个不同服务来源和三个不同 mTLS 证书指纹。必须核对真实部署清单与 Worker 入口，禁止复用生产绑定。
- USERS_STAGING_QUALIFICATION_MTLS 仅密码登录准备工作区，独立 verifier 和 registrar 及专用 socket。不得开启续期。USERS_STAGING_SETUP_MTLS 对应 staging_workspace_setup 的 status/create/resolve。USERS_STAGING_TEXT_MTLS 只允许 ownerTextPolicies。后两路仅用受审 API 到 request 身份和 goal_c_r3_api 双请求 profile。保留独立服务日志与数据库提交的关联，禁止日志代替事务观测。
- 必须先取得可审的实际目标适配、可回退安装和开闭权限、真实邮件和观察方案。创建后再绑定实际 Ref、PG 170011 或 170012、issuer、JWKS、Direct DNS 和 TLS、双栈限制和管理面恢复、角色与平台 ACL。拒绝任何非预期目标。V5 仍须两账号正常建站、同站双语编辑、刷新重登、私人预览及未发布核对。无法准入即关闭入口，停止业务并回读，撤销临时身份，校验证据，核准唯一 Ref 后删除并核对停费。
