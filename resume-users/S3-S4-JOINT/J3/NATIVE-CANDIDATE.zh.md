# J3 十模块显式文本保存与私人预览候选

盘点入口为 `example-cv-users/scripts/j3-j4/bind.mjs --inspect J3 <run-id> <playwright-module>`。候选绑定源码 HEAD、Worker 全工件、运行依赖、基础 SQL 及派生基础、工具版本、合成身份、专用目录／端口和预算。Worker 工件由入口从干净 HEAD 的 Git 快照在本机新建并逐文件校验。正式执行为 `NOT_RUN`。

## 继承与新增真实验证

继承 S4.7 原生持久化、CAS、原键、回执、Skills 和多浏览器证据，以及 S4.8 私人已保存预览与草稿、固定发布示例隔离证据。本轮输入修复影响 React 事件与本地预览焦点。持久化、权限服务和业务 SQL 沿用原合同，J1/J2 原回执和工件绑定保留。

| 顺序 | 业务断言 |
| --- | --- |
| 闭态 | PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、实际 Workers 和两款浏览器在本机专用环境。核对实际集群、监听、schema cache、闭态和公开拒绝。Storage 1.98.0 作为联合版本基线，J3 不启动 Storage。 |
| 身份和建站 | 两位合成 Owner，经真实 GoTrue 登录与短 Grant；真实注册证明、建站 RPC 及建站原键。核对首次进入编辑器、Owner mirror、两站归属及 revision 0。 |
| 十模块 | Profile、Introduction、Education、Experience、Projects、Skills、Awards、Contact、Links、Website Text。双方各显式保存中英文，核对 Worker 与原生请求、revision、数据库摘要。重复列表加删、稳定 UUID、排序。填写示例不进入持久数据。 |
| 并发与原键 | 两个标签页重叠，陈旧 CAS 拒绝、独立模块脏状态与保存中编辑保留。真实重复 POST、丢回执、原 UID、SID、site、section、request ID、摘要、base revision 对账。未知时冻结新写，保持原键。 |
| 预览和身份切换 | Chrome 与 Safari 对照实时草稿、双轮私人已保存源、固定合成发布快照及其 revision。两轮期间变化或者部分失败安全拒绝。刷新、重新登录、换号、匿名、跨租户和旧 Session 隔离。发布、Outbox、文件、分享与 AI 闭态。 |
| 退场 | 收回 Grant、短代次、临时角色、Session、刷新令牌；测试过期、错绑工作区与急停。独立验证拒绝无数据库副作用及进程、socket、监听退场。 |

Projects 的方法按项目和语种保存独立 UUID，现有数据库 DTO 没有跨语种关联键。按位置猜测会将旧单语记录误配。下一步需定义版本化配对键、旧行兼容和回放规则。现有编辑器内配对参与回归。主题及字体目前是按账户隔离的工作区内存设置，文本、预览和发布 DTO 未定义持久外观。二者均需独立设计读写、历史和恢复归属，再按变化定向补验 J2-B/C1。本轮未新增业务 SQL。

## 预算与执行准入

无文件路径采用现有非批量调用。每个普通读取最多 1 Worker、2 Auth、2 binding、2 RPC，Introduction 保存计入最坏 4 个 RPC，保存及原键包含站点归属。完整私人预览两轮合计 24 个 RPC，另计资格 HEAD 和 Auth。正常／启动 **3,255**、独立退场／对账 **212**、总上限 **3,467** 次计量 HTTP。包含两款浏览器各最多 240 次静态请求，并分别限制页面、文本、预览 GET、资格 HEAD、保存、登录和退出。各层 HTTP、SQL、原键、两层写入、登录、Grant、自动请求及时间窗口的上限联动，见 manifest 的 scenario。

当前工件通过两位合成 Owner 的真实 Worker 回放。每次完整私人预览观察到 24 次内部 RPC，另验证保存丢回执、原键、重放、陈旧 CAS、错绑与撤权的响应。预演的 Auth 和 SQL 侧使用合成响应。

盘点已冻结。历史 S4.7/S4.8 执行入口绑定原阶段。业务窗口的上限为 18 分钟，并在开闸前取 Session、Grant 及代次最早到期时间与控制器时间上限的最小值。安全窗口另有 15 分钟和 12 次闭态变更计数。候选已绑定闭态 transport 派生 SQL 及文字窗口 SQL。首次建站仍沿用原注册证明、Grant 和建站原键流程。建站阶段闭态后，窗口 SQL 仅开放文本及必要资格 RPC，并验证 schema cache 已将 Owner RPC 路由到 PostgreSQL 并返回闭态 503 / PT503。开闸事务必须核对专用 Unix socket、集群与数据库指纹、确切 Owner／Session／Site／Grant／已消耗签发证明。退场先关闸、撤权，服务退完后清理 Session 和刷新令牌，最后以独立只读连接核查锁和授权。合成目录上的 PostgreSQL 单测已验证成功路径、身份不符、缺资格、发布权限混入拒绝和重复退场。已将闭态预检、合成建站资格回调、保存矩阵、独立回执、CAS／浏览器步骤、撤权与清理编为控制器。用实际 Worker 的合成后端跑通两位 Owner 各十栏目及五次记录修改，共 25 次保存和两份私人预览。断回执先冻结写入，只按原 Session 和原键对账。独立关闭、只读观察与进程退场即使控制器超时也分别尝试。GoTrue、建站、签发 Grant、Unix PostgREST、Worker Cookie、绑定预算及原键对账已接入原生驱动。入口需要与绑定同一个运行 ID、锁定的合成建站原键及批准有效期。此前已验收的 M1–M7 先完成闭态基础与站点，再安装冻结的后五份文本 SQL。测试验证精确专用目录和 socket、错误批准及目录复用拒绝、实际 Worker 的并发单胜、同键重放和断回执的原键只读对账。同一驱动已接入 Grant 撤销和 Session 过期的独立主体、Worker 读写拒绝及原键无副作用观察，状态变更 SQL 已在一次性目录验证。Chrome 和原生 Safari 已接入同一本机 HTTPS Worker 入口及逐层计数。浏览器验证可信按键输入、刷新、未保存草稿、双语已保存预览与十个栏目 revision、发布关闭、退出、旧 Cookie 拒绝与新账号的独立保存内容。换号先核验 GoTrue 已结束旧 Session 及刷新令牌，再以独立 SQL 撤销旧 Grant。新 Session 以精确 UID、SID、站点及剩余期限进入签发，注册角色在签发后立即恢复 NOLOGIN。PostgreSQL 一次性合成目录已验证拒绝旧 Session、仍可用的刷新令牌、错误站点和重复开放角色。合成预演使用实际浏览器及 Worker 工件，已保留请求清单和两款浏览器截图。Chrome 和 Safari 各通过真实保存按钮提交一笔 Profile 写入。Chrome 第二个标签页提交陈旧 revision 并取得 409，两个标签页均保留待编辑内容，主标签页也保留了其他栏目的未保存内容。驱动在转发前绑定 Cookie、scope、站点、原键、摘要和 basis，校验回执和独立读回。丢回执时停止浏览器写入，只用原键核对应用回执和数据库。

此候选继续只读盘点。原生服务链正式运行、物理键盘及实际 macOS 输入法、最终独立复审均待完成。当前发布快照选择验证闭态，固定示例继续继承 S4.8。J3 完整 PASS 尚未授予。

[诊断与人工验证](EDITOR-INPUT.zh.md) · [S4.7 真实补验](../../S4/S4.7/BATCH-C2-R02-USER-ACCEPTANCE-READY.md) · [S4.8 真实预览](../../S4/S4.8/BATCH-D-R02-ACCEPTANCE.md)
