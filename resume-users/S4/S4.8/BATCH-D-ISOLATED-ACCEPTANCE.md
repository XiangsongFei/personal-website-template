# S4.8 Batch D 集中隔离验收

`s48-preview-acceptance-r01` 在真实预览的闭态校验阶段停止，终态为 `STOPPED_AND_CLEANED`。已完成本机 PostgreSQL、GoTrue、PostgREST 与 Users Worker 的运行绑定、闭态安装及清理。S4.8 文本业务窗口未开启，正式浏览器业务用例未运行。当前继续保留 `S4_8_LOCAL_DEVELOPMENT_COMPLETE`。

## 真实结果与合成证据

| 用例 | 本轮真实结果 | 可用证据 |
| --- | --- | --- |
| 闭态安装和 schema cache | PASS | M1–M7、S3.6 01 和 S4.7 01–03 的摘要与预期一致。真实闭态 RPC 缓存在重载后从 `404 / PGRST202` 转为原生 `503 / PT503`。两个 Owner 的 Session、访问 JWT 和 Grant 各余 1,799 秒。 |
| 私人预览闭态 | 原生拒绝 PASS，驱动断言 FAIL | Worker `HEAD` 返回 503。下游 `get_my_site` 返回 `503 / PT503`。原断言要求 403，触发 fail-closed。 |
| 当前草稿 | NOT_RUN | Chrome 合成预演通过双语编辑、记录新增/删除/排序、指导层和改动高亮、关闭后草稿保留。 |
| 已保存私人草稿 | NOT_RUN | 合成预演用当前构建完成两个站点独立读取、每次完整来源读取 27 个文本 HTTP、混合栏目 revision、`no-store`、双轮之间提交、部分读取失败和旧响应失效。合成 PostgreSQL 替身不具备真实持久化证明。 |
| 已发布快照 | 按范围采用合成 PASS | 真实浏览器确认入口关闭且无正文，纯映射测试覆盖完整不可变输入、未发布、撤回、权限不足、不可用、缺失字段及安全公开链接。实际发布和撤回为 S4.11 未运行能力。 |
| 主题、滚动、定位和响应式 | NOT_RUN | Chrome 合成预演通过双语桌面、移动端、三档缩放、三款配色、两套字体、两档排版、六个栏目开关及恢复默认。原生 Safari 合成预演通过桌面和手机、85% 缩放、联系导航和返回编辑器。Firefox 与 Playwright WebKit 沿用 S4.8 合成结果。Edge 未安装。 |
| 匿名、跨站、Grant 撤销、Session 过期、退出换号 | 业务开窗用例 NOT_RUN | 合成预演通过相应响应和界面状态，原生撤销与过期仍需真实验证。 |
| S4.7 与 S2 回归 | 本地 PASS | Users 共 238 项通过，TypeScript、ESLint、Build 通过。S4.7 的真实 G-READ/G-SAVE 仍为 LOCAL_PASS。S4.8 无新的开窗 G-READ/G-SAVE 结论。 |

真实运行检查了两次真实登录、两条临时 Grant、两名 Owner 和两个站点。没有文本保存入口调用、业务持久回执或待核对写入。预演中的 HTTP 200 保存回执、内容和 revision 来自合成后端。旧的 S4.7 原键恢复和 Version 16 工作区导航及安全链接证据仍适用，本轮业务代码和 SQL 未改动。

## 停止原因与修正

`get_my_site` 先进入 `lock_business_qualification`，后者先确认全局 proof 配置。全局门关闭时 SQL 合同返回 `PT503`，Users Worker 透传为 HTTP 503。403 对应门开启但身份或资格被拒绝的路径。原驱动仅预演了开窗流程，闭态 Worker 断言没有进入同一套预演。

修正后的真实入口和合成预演共用闭态检查，要求 Worker 503、原生 `get_my_site 503 / PT503`、`no-store` 且没有发出 Cookie。最终合成预演 266 次文本 HTTP，含闭态请求，按同一链路估计真实执行约 275 次，独立保留 24 次对账及退场额度。回归拒绝把 schema cache 的 `404 / PGRST202` 当作闭态证明。保留 r01 历史失败及原始回执。未发现需要修改产品的缺陷，修正仅涉及驱动和定向测试。

两轮读取核对的是同一站点上两组完整且相同的栏目 revision 和规范正文。后续可使用观察区间之间的稳定版本边界；数据库事务级快照仍需要一个专用读取合同。

## 预算、退场和外部状态

| 项目 | r01 实际／上限 |
| --- | --- |
| 独立真实环境 | 1／1 |
| Worker 与下游文本 HTTP | 7／360，包含闭态探测 |
| 显式保存／原生保存入口 | 0／0，合计 0／8 |
| 原键类探测 | 4／8，均为闭态/缓存探针 |
| 独立只读 SQL | 13／24 |
| 登录／Grant／代次 | 2／4、2／4、1／1 |
| S4.8 文本业务窗口与新增云费 | 未开启，US$0 |

独立 PostgreSQL 连接验证业务门、文本写入、公开读取和 Outbox 已关闭，活动 Grant、代次、Session、刷新令牌、额外连接、临时可登录角色及 RPC 执行授权均为 0。运行器清除了专用数据库目录、Unix socket、GoTrue、Users Worker、Chrome 验收实例、Safari WebDriver 和临时二进制目录。退场后复查三个专用回环监听，均为空。GitHub 写入、Cloudflare 写入、Docker 操作及托管数据库请求均为 0。Cloudflare 只读复查确认 Version 16（`c5e3a7a9-4b39-4835-b9bb-1653db2cda08`）仍承接 100%，无私有文本运行绑定。

本轮绑定代码 `4a7b9c6db7850eac92d82f815d611b4860538454`，完整构建 SHA-256 `7f7ff1816535873e8591f5c4577a4792158f31bbc7c6de5d3e439ca3ce6d3729`。运行清单、回执、日志和图像保存在 Git 忽略目录。真实运行在产生业务截图前结束，视觉材料来自真实浏览器的合成预演。

- [r01 运行清单](../../../example-cv-users/.runtime/s4-8/s48-preview-acceptance-r01/manifest.json)，SHA-256 `0d8f015f0c1c990f83a27ab9c994be5c58dcefd6a7dc388db7a7d5f18a39d9e2`
- [r01 脱敏回执](../../../example-cv-users/.runtime/s4-8/s48-preview-acceptance-r01/receipt.json)，SHA-256 `fc552d3bbbe57461eeff9eca00d95602de14411ff28c47b6f1589f153dd00dc9`
- [合成预演截图索引](../../../example-cv-users/.runtime/s4-8/batch-d-rehearsal-1795881478/SCREENSHOTS.md)
- [既有 Firefox、WebKit 与 Safari 验证](../../../example-cv-users/.runtime/s4-8/local-20261128/SCREENSHOTS.md)

## 剩余能力和准入

外观设置目前保留于编辑器工作区内存。数据库持久化需要站点级外观设置对象与独立 revision、经 verified Session 和有效 Grant 授权的 Owner 保存接口、值域白名单及 CAS。需另行验收刷新回读、原键对账、拒绝后的无副作用、跨站隔离及并发。S4.11 还需可信读取、与发布版本一起冻结的全站文字及外观、撤回和缓存失效。

`S4_8_DELEGATED_USER_ACCEPTANCE_PASS` 和 `S4_8_READY_FOR_GITHUB_DELIVERY` 均未达到。在另行批准的一次新本机隔离运行中，使用已修正驱动补齐 A/B、真实身份及代执行浏览器用例，并保留同级退场证据。其余 S3/S4.7 矩阵和发布接线继续沿用现有范围。
