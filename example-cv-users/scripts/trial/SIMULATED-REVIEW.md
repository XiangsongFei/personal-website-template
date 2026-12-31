# 唯一虚构试点 · 独立模拟审核

仅 Mac 可合并和执行正式操作。本功能默认关闭，未授予正式审核、真实企业认证或模型调用资格。无需为测试审核人添加 staff 记录。原 native.example.json 及其正式审核方式不变。

## 独立资格

- 仅使用现有虚构空间。采用 simulated-review.example.json 的结构，保留现有 Users 名称、全部绑定与真实迁移历史。不要把示例当作线上配置。复用 #334 的 EnterpriseMaterialTrial 与相同命名空间，不再次申请该类。
- 只允许 simulated。使用 simulatedReviewer 替代 reviewer，不能同时配置。id 为明确指定、已验证且无企业成员、所有权或任何 staff 记录的独立测试账号。与申请人、HR、虚构空间及 appointment 均不同。appointment 每次新任命使用新的 UUID。expiresAt 是不晚于试点 until 的 UTC 毫秒时刻，到点失效。
- 使用现有 ECV_REVIEW_MODE、ECV_REVIEW_ORGS 及 ECV_REVIEW_TRIAL 选择单一测试计划。不得配置 provider、模型密钥、价格或预算批准票。本角色不获得后台或企业页面入口，审核操作使用下述独立脚本。正式 provider 仍限独立有效的正式 review 角色和原资格，不能使用测试审核记录。
- 使用单独回执表 simulation_decisions。仅返回试点、状态、版本、计划指纹和脱敏回执等必要字段，不提供草稿、岗位、人才、联系方式、用量或旧账。回执不是授权票。独立的任命标识也参与草稿范围。

## 资格读取与回退前置

现有企业列表会隐藏部分成员，不能用于证明账号无企业关系。新增 simReviewerScope 只在服务器签名链内使用，返回当前身份和指定审核人是否符合条件的两个布尔值。没有新增浏览器业务指令或公开数据库函数。缺少该读取能力时新模式拒绝请求，不能降级到目录检查。旧版正常审批不依赖该查询。

以下工具仅在本地生成 SQL 文本，不连接数据库。使用已经复核的 PG17.12 合成前置，选择 original、members、original-contact 或 members-contact。check 对照精确函数摘要。当前项目的 URI、标识和任何认证信息均不应写进交接。
~~~sh
node scripts/trial/eligibility.mjs original check
node scripts/trial/eligibility.mjs original up
node scripts/trial/eligibility.mjs original down
~~~
仅在独立数据库变更审核后按实际路由办理。生成物继承项目既有事务、角色、版本、TLS、项目和前后摘要门禁。同一连接中须先明确设置 ecv.sim_reviewer 为 simulation-review-v1-up 或 simulation-review-v1-down。只在对应前置匹配时执行一次。缺失或不明即停止。既有成员或联系功能迁移会校验路由摘要，切换这些版本前先停用本试点并还原此增量，再以正确版本重审。不修改正式审核规则、staff、成员和企业表。

## 分人操作

先在本机放置最小配置投影。离线 plan 不连接正式环境。交叉审核、指定身份和受控启用条件满足后，才由 Mac 按 NATIVE.md 的 operatorConfirmed 与 origin 约束运行，按每次 status 结果取最新 VERSION 和 STAMP，不把身份或配置发给云端。

~~~sh
node scripts/trial/native.mjs plan "$FILE"
node scripts/trial/native.mjs status "$FILE"
node scripts/trial/native.mjs submit "$FILE" "submit@$VERSION@$STAMP"
~~~

第一位身份仅申请。第二位测试审核人在新的浏览器会话内核对状态，只能对 submitted 选择 grant 或 decline。只能对已获准的 test_only 执行 stop。每次独立人工决定，不能脚本自动串联批准。
~~~sh
node scripts/trial/native.mjs status "$FILE"
node scripts/trial/native.mjs grant "$FILE" "grant@$VERSION@$STAMP"
~~~
拒绝或停止时分别将动作名和确认参数前缀一同改成 decline 或 stop。丢失响应时先查 status 核回执，不再次提交。脚本核对回执 ID、状态、范围和版本，并另行回读。停止后须重新申请。撤销审核人由申请人执行，不是测试审核人的额外权限。
~~~sh
node scripts/trial/native.mjs status "$FILE"
node scripts/trial/native.mjs revokeReviewer "$FILE" "revokeReviewer@$VERSION@$STAMP"
~~~
撤销关闭该任命并持久保留，不能用同一 appointment 重开。换人或过期重任需全新 appointment、申请及核对。角色或组织资格变化会使检查失败。移除配置前应先正式撤销，并保留决策库。紧急关停先关闭整个试点，不能把临时关闭或配置回滚当作永久撤销。

## 本地验收

~~~sh
S5_PRODUCTION_BUILD=1 npm run build
npm run typecheck
node --test tests/simulation-review.test.mjs tests/native-trial.test.mjs
node --test --test-concurrency=1 tests/recruitment/simulation-review.mjs tests/recruitment/trial-native.mjs
PRIOR_USERS_DIST="$OLD_DIST" node --test tests/recruitment/simulation-review-upgrade.mjs
~~~
OLD_DIST 为独立构建的 #334 合并版本 dist。旧代码拒绝新计划，原有审核状态不被模拟回执覆盖。回退时先停止、撤销、关闭试点，保留独立存储，不还原旧授权快照。恢复旧 Worker 和旧配置，再按匹配的 down 还原资格投影。核实代码与数据库回退后权限及历史均正常。已失效资格不得因回退而自动批准。
