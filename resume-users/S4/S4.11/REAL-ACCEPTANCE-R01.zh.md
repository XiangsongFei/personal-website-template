# S4.11 r01 真实隔离验收

运行 `s411-publication-acceptance-r01` 的终态为 `STOPPED_AND_CLEANED`。已使用 1 次真实运行，备用 r02 未启动。本轮停止条件为 Alice 的首个发布原键缺少独立 PostgreSQL 对账，原始状态保留为 `UNKNOWN`。

## 运行绑定

- 实际源码 `aea092f9e605625ec4a2605bae42ab1288ffe521`。Worker 工件 SHA-256 为 `8e515ecc1abc11fce0aad8d3e678a68bca01e1cf1fceb66364fbcebe178658ae`。
- PostgreSQL 17.12、GoTrue 2.198.0、PostgREST 16.6、真实本机 Users Worker、Chrome 与原生 Safari。匿名入口实际使用本机 HTTPS，PostgreSQL 和两套 PostgREST 通过该次运行的私有 Unix socket 接入。
- GitHub main 已通过正式 API 核对为 `c10cb169f6d9f5bbcdfb4030c19c16f2887e0984`。Cloudflare Deployment `ba00cb25-65dc-41c4-a436-41fc6529e175` 的 Version 27 `edf42264-9576-4685-9aba-527a6ddef05c` 为 100%。GitHub 和 Cloudflare 写入均为 0。

## 可继承的真实证据

| 范围 | r01 结论 |
| --- | --- |
| 闭态安装 | PASS。SQL、执行角色、RLS、ACL 与两个 PostgREST schema cache 已核对。应用经真实 GoTrue 登录，独立连接确认两个 Owner、Session、刷新令牌及相应资格。 |
| 十栏目保存 | PASS。Alice 的 Introduction 与其他九栏目真实保存，发布状态读取返回十项 revision 1。包含双语、稳定记录 ID、排序及项目方法。 |
| 十栏目发布快照 | UNKNOWN。Alice 的提交未取得独立 PostgreSQL 持久回执及快照对照。 |
| 原生 Safari | PASS。Bob 真实首次发布、更新发布、撤回，并打开发布活动及不可变版本。独立 PostgreSQL 观察了两份快照、三个经审计的发布事件和三个待处理 Outbox 事件，撤回后保留 revision 3、清空当前指针并保留历史。 |
| Bob 重新发布 | 已观察 Users Worker 及原生 RPC 返回持久回执，HTTPS 重新读到已保存的 Bob 简介。该步骤的原始回执保留。 |
| 匿名最小读取 | PASS（已执行范围）。Bob 发布前为 404，发布后只返回双语姓名和简介，更新后读到新简介，撤回后为 404。检查了错绑 Host、未知地址、响应缓存头及 Cookie。Alice 撤回而 Bob 同时保持可读的情景未执行。 |
| Chrome | PARTIAL。打开真实 Owner 工作区，读取已保存的发布检查，发出真实首发。原键恢复、更新、撤回和完整历史流程未通过本轮验收。 |
| Outbox | 持久待处理事件 PASS（Bob 已核验三个）。本轮实际投递和消费状态矩阵 NOT_RUN。 |
| 权限负例 | 闭态、身份绑定和资格建立取得真实证据。完整跨租户、撤权、过期及真实急停矩阵 NOT_RUN。 |

## 停止与原键

并发观察器在释放锁前未观察到两个符合旧过滤条件的 PostgreSQL 等待者。锁释放后，两个真实原生请求均以同一原键和同一摘要收到 HTTP 200，桥接层按计划丢弃其中一条应答。异常路径先于这两条响应结束检查待处理状态，未发出原键查询。r01 的独立数据库连接已经关闭，专用集群已清理。当前证据不足以独立确认提交次数、持久快照内容和全部副作用。

本地驱动已修改为用 `pg_blocking_pids` 按锁持有者核对 PostgreSQL 阻塞链。异常路径先冻结新提交，等待已发请求结束，再按相同 Session、站点、原键和摘要进行 HTTP 与独立数据库对账。浏览器合成回放在两条请求发出后故意停止观察，取得原键确认且未再发新提交。r01 原始结果保留。[PostgreSQL 17 函数文档](https://www.postgresql.org/docs/17/functions-info.html)

## 实际预算与退场

| 项目 | 实际消耗 |
| --- | ---: |
| HTTP / 浏览器相关 / 匿名请求 | 290 / 187 / 11 |
| 用户发布入口 / 原生发布入口 | 6 / 6 |
| 用户文本保存入口 / 原生保存入口 | 11 / 11 |
| 原键 HTTP / 独立 SQL 观察 | 3 / 34 |
| 登录 / 显式刷新 | 2 / 0 |
| 基础 Grant / 专项资格 / 代次 | 2 / 4 / 1 |
| Outbox 调用 / 实际投递 | 0 / 0 |
| 云端新增费用 | US$0 |

独立连接确认业务、发布、文本保存、匿名公开、历史、文件和 Outbox 均已关闭。资格、Grant、代次、Session、刷新令牌、专用连接和临时调用授权归零。活跃域名归零，临时登录关闭，PostgreSQL 和 PostgREST socket、GoTrue 与 Worker 监听、专用集群及临时构建目录已清理。没有 Docker 或托管 Supabase 请求。

私有证据位于 `example-cv-users/.runtime/s4-11/s411-publication-acceptance-r01/`。原始 `receipt.json` SHA-256 为 `fb31d129e7320737f3747105a0deb55990e4a5a1798135b6f568bdec3d75e2ad`。运行 `manifest.json` SHA-256 为 `022edd5042040f87301970535904d3e219d6396bfdc23cd81ef6617e14997f1b`。真实截图和 `safari-real.json` 已单独保存。

S4.11 的三项真实完成标识均未授予。完整公开字段、真实公开图片及 PDF、正式边缘传播、整站命名与恢复、HR 分享和生产激活继续独立延期。

## 停止后的本地回归

Users 全量 301 项通过。S3 离线 988 项通过、4 项历史跳过，原生运行时核查、SQL 源码及 ACL 核查通过。TypeScript、修改范围 ESLint、Build、原键退场定向测试及浏览器合成故障回放通过。修复涉及验收驱动及测试，r01 的工件摘要绑定继续使用运行清单中的原始值。
