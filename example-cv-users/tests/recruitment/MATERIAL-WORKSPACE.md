# 企业岗位与资料助手 · 私有工作台候选

默认维持原页面和关闭状态。入口在已保存岗位的“编辑条件”和授权人才的“单独复核”。先选择企业和已保存岗位，使用“单独复核”才能为对应岗位准备面试与邀请稿。未选岗位时仅整理授权摘要。尚未保存的岗位更改不参与生成。六项任务均为人工核对私稿，不修改原岗位，不发信、不评分、不发布。

## 独立复核

进入 example-cv-users，使用 Node 24.22.1、项目依赖、已有的实验 Docker 环境及 Chromium。S5_PLAYWRIGHT_MODULE 指向已有 Playwright 的 index.mjs。PG17.12、GoTrue 和 PostgREST 由现有隔离夹具建立。全部账号为虚构身份。

~~~sh
npm run typecheck
S5_PRODUCTION_BUILD=1 npm run build
node --test tests/recruitment-material-workspace.test.mjs
node --test --test-concurrency=1 tests/recruitment/material-workspace.mjs tests/recruitment/material-browser.mjs
~~~

第二组用生产形态编译的应用。浏览器测试仅把相同来源请求送到本机 Miniflare。将 NIGHT_SHOTS 指向已创建的本地目录可保存合成截图。服务阶段在 tests/recruitment/material-fixture.mjs 组装。内置模拟适配器返回带出处的原句，不能用于评价模型文案。首次启用应限定两家虚构企业，不接入真人资料。

## 接线与停用

只有同时配置 ECV_REVIEW_MODE 为 private-v1、ECV_REVIEW_ORGS 为无空格的企业 UUID 逗号清单，以及 ECV_REVIEW_SERVICE 私有服务绑定，页面才显示局部助手。现有 Users Worker 的 /api/recruitment 处理 reviewMaterial，沿用会话及工作空间校验。服务端重读已认证企业、角色、岗位版本和现时授权卡片；目前仅查企业目录前四页，超界保持关闭。阶段 9、11 均需可用，邀请另需阶段 10 与当前联系授权。每次生成返回前再次比对来源。撤权后不再允许读取，物理保留期需另定。

内部 Fetcher 只接收 POST https://editor.invalid/internal/materials。这是绑定的路由标识，不配置公共主机。禁止公开内部端点或把浏览器请求直接转给它。lib/recruitment-review/workspace.node.mjs 的 privateEditor 运行于 Node，不能直接移入边缘 Worker。示例以本地持久 SQLite 单写者承载，自动创建企业草稿、生成结果和独立预算用量表。正式托管、服务间来源确认、存储保留与恢复策略需另审。停用时移除模式和绑定，保留原用量与待核记录，不自动释放。

## 仅供获批的 Mac 实验端

以私有服务适配器提供 generate(context, {request,signal}) 与 receipt(key)。前者接收专业提示、仅限当前作用域的编号原文和输出 schema，返回符合合同的结构化对象。模型不得自建事实基准，所有结果送人工复核。后者依据 org、actor、batch、request、fingerprint 读取独立最终回执，返回同一组标识和全局唯一 id、final、state、amount。金额为整数纳美元，单次上界 hold、批次 cap 及 requests 由受信端设置。不确定时返回 null。仅内部 reconcile 可向原回执端核账，不能由客户端传入金额。不得把本机模拟的企业额度替代跨企业真实总账或在新批次重置既有预算。

首轮实测前仍须由 Mac 在现有预算与授权内接入真实适配器、限制总量并确保错误不会自动重发。不要从本机示例推断已具有真实模型接入权、真账单或正式业务开放。

第三批真实适配器默认拒绝缺少 providerOpening 的配置。由 Mac 从正式台账确认 calls（先前已消耗的请求总数）和 occupied（先前结算加未决保守预留，整数纳美元）。开账值只包含尚未纳入此单一账本的先前记录。不要重建账本、替换批次或改变开账值。所有企业共用同一持久数据库和唯一调用端，首笔预留固定开账值。无法核准外部余额、并行外部消费或单次最大费用时保持关闭。未决回执不自动释放，适配器必须保证单次不能超过 hold。云端仅运行合成测试。
