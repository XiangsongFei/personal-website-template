# Fictional site · controlled publication

## 生效条件

1. 复用 #335 已安装的模拟审核投影，ECV_REVIEW_TRIAL 必须是原 trialOrg、模拟模式和指定模拟审核人。使用全新、仍有效、明确 grant 的模拟决定。provider 关闭。ECV_ENTERPRISE_PREVIEW 为同一特定 owner 的 synthetic-owner-v1 预览及其有效期。
2. 只绑定原 Users 内部 CompanySite、CompanyAddress 及其 ECV_COMPANY_STORE、ECV_COMPANY_ADDRESSES。实际迁移前先核部署中已有的 SQLite 类 RecoveryState、PortfolioGrants、EnterpriseMaterialTrial 和历史迁移标识，原名称、命名空间与迁移历史全部保持。仅在另行获批后由 Mac 按实际已安装状态追加缺失的类。这里不改配置或部署。
3. ECV_VIRTUAL_PUBLISHER 单独指定 JSON，包括 mode=virtual-site-v1、confirmed=true、独立审批 approval UUID、授权决定 receipt UUID、org 和 owner、slug=fictional-studio、正整数 epoch、Unix 毫秒 issuedAt 和 validUntil。签发时间不得早于审核决定，最长 24 小时且不能超出模拟审核委任、模拟计划和预览期限。绝不将模拟决定编号当作独立审批号。换批需新 approval，旧存储不被继承。失效或撤回时先移除许可。不要复用已撤回旧许可。
4. 仅开放 /company/virtual/fictional-studio 及该命名空间的图片地址。访客主机须与 ECV_COMPANY_ORIGIN 当前受控源匹配。禁止同时配置真实企业模式、真实名单、真实发布或目录。原企业地址、认证和招聘命令不开放给此身份。真实域名绑定及 DNS 未执行。
5. 资格有效的所有者登录虚构工作区后，点击“编辑虚构测试官网”。复用企业编辑器、保存、提交审核、手动授权图片和明确确认发布。撤回后旧地址应不可访问。访客端明示虚构，不展示岗位、联系方式栏目或获准团队信息；禁止录入真实信息，需另行人工检查自由文本、图像与外部链接。模拟审核人、HR 和其他账号不得编辑或发布。

## 复核与关停

- 每次编辑调用前后通过原有签名网关复核试点所有者及模拟审核人资格。读取访客指针时复核模拟决定、审批期限和独立目录。使用虚构站专用 DO 键，同时关联指定试点和独立审批。普通企业分支不会从外部编辑输入获得模拟资格。
- 关闭时撤回发布，再移除独立许可，保持原三类及新增两类的身份和存储，复核访客及旧图 404、模拟审批仍可读。撤权恢复须经重新审批而非找回旧许可。上线前由 Mac 验证当前恢复水位与角色失效响应。
- 真实 PG/Worker 联合夹具 tests/company/virtual-worker.mjs 覆盖先模拟授予、再独立开启、拒绝真实招聘、人工发布、同结构停用、重启及模拟资格停止。此子工作线按主端指令不执行构建或 PG；主端需在组合树发布形态运行 node --test --test-concurrency=1 tests/company/virtual-worker.mjs。若组合树启用额外导航门禁，要保持 nativeTrial.virtual 的现有专属 owner 绑定生效。

## 注意

先合入单账号导航开关。匿名读取不使用个人登录态，不能自动观察 PG 角色变化。调整模拟审核人、所有者或者签名投影前必须先撤回网站并停止单独发布许可，再核对旧链接。停用开关与撤回发布不同，临时关闭后恢复同一有效审批可再次访问已发布版本。长期撤权须在模拟审核侧明确停止，保存独立水位，禁止恢复旧审批。
