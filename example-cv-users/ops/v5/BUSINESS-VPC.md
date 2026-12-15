# V5 业务私网运行合同

此候选只生成无路由配置。实际创建、安装、窗口和流量分别按目标审批。仓库内 v5-approval.ts 为 null。禁止复用传输实验的项目资料、证书、应用、令牌和定时器。

1. 先冻结新项目的组织、Ref、PG、集群及信任材料。按 #200 原路径复核 SQL 和原生身份。只有该批两个获准试点账户，关闭活动续期、文件、AI 和发布。私人正式产品不安装此建站增量。
2. 在新业务窗口创建独占 ecv-v5-business Tunnel，QUIC，唯一兜底 http_status:404，无路由。逐路独立 CA 签发精确服务主机名的服务端证书和独立客户端证书。三个 HTTP 类型服务仅开 HTTPS，verify_full，127.0.0.1 上 qualification、setup、text 依次 9541、9542、9543。名称为 ecv-v5-business- 加服务名。VPC 服务持有客户端绑定，Worker 不接收证书私钥。分别记录审批值和平台实读。
3. 目标决定增加 vpc。字段见 lib/v5-vpc.ts。accessIssuer 为专属团队 HTTPS 源，aud 属于本次业务应用，ownerHash 为负责人邮箱去首尾空格、小写后 UTF-8 的 SHA-256。Worker 使用自己的 RecoveryState 命名空间、单人 Access、无预览和无 workers.dev。先用无路由闭态版本取得独立平台标识。按本次决定分别构建接收器和 Worker。禁止把实参提交仓库。
4. OVH 仅在另批后安装 /opt/ecv-v5-business 下 root 只读的 business-connector.py 和 cloudflared 2026.12.0 linux-amd64，二进制 SHA-256 为 55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef。单元默认拒绝手启。API 与登记 socket 先就绪，接收器通过三组凭据校验后仅监听回环。管理面先武装独立定时停止。business-window 四个十进制数分别为 ecv-staging 主 PID、启动 ticks、业务起点和本次批准的绝对截止 Unix 毫秒。截止不得晚于单独批准的业务终点或项目到期，预留撤收时间。business-token 仅供该单元。进入业务窗需要 runtime-approved 和 business-approved，禁止 ingress-approved、transport-approved 和 private-approved。
5. workerVersion 取独立实读，业务绑定与直连互斥。生产、直连、探针均无兜底。按固定目标、无路由预检、Access 及服务读回的顺序放行。静态资源内部路由不传 ctx.access，须按 [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) 与[签名断言](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)在真实入口验证。缺少断言或断言不匹配一律不能进入应用。不得记录断言、Cookie 或内容。真实应用仍需自己的 Auth、当前资格和数据库检查。
6. 从本批启动回执取起止 Unix 毫秒，以十进制字符串 `start:end` 写入观测 `host.businessWindow`，另从独立短定时器读回 `host.shortDeadline` 毫秒。必须与 end 一致，窗口不得超过 885 秒或超出目标授权。核对 Worker 版本的 `USERS_V5_BUSINESS_WINDOW` 与回执相同。缺项禁止开放。长定时器不得代替短定时器。
7. 以短截止为 T。T−90 秒 VPC Worker 停止受理新请求，在途响应仍受原截止约束。操作者在 T−55 秒前启动原有 shutdownOrder，逐项读回停签、停写、撤权、连接清零及原键对账。T−40 秒连接器独立发送一次 TERM，cloudflared 宽限 20 秒，包装器最多等 30 秒。异常立即收口，不等对账、不续窗。保留短定时器和绝对硬停。drained 只说明已请求正常退出且子进程返回 0。判定完整退场还须关联入口拒绝、数据库停写、在途操作终态、隧道连接和各服务的独立回执。
8. 独立停连接器、接收器、登记 socket 和下游进程，核对 PID、端口、连接归零，按 renderV5 清单复核撤权，禁止重复执行已提交的停写脚本。按本次 ID 清除专用域、Worker、Access、命名空间、服务、证书、Tunnel 及运行材料，保存撤收回执。审批、预算或时钟失效即停。身份、密钥、角色和资源不得转交其他项目。

## Hosted 数据库归属

原集群名含 Ref 的合法目标沿用原路径。通用名称只接受精确的 `main`，必须另有受审的 `V5Decision.identity`。审批和原件由操作者独立核对后编译，仓库批准值仍为 null。字段匹配不能证明审批人身份。禁止从请求、环境变量或单条 SQL 返回自行构造批准。

1. 用独立的只读范围 `Scope` 指定组织、项目名、Ref、Direct 主机、版本、集群、CA 文件 SHA-256 及读窗。通过对应 Ref 的管理 API 取得项目元数据和 `ops/v5/identity.mjs` 的 `identityQuery(ref)` 单行读回。将项目 id 与查询所选 Ref 独立比对，SQL 里的 project 是摘要域标签。将 organization_id、database.host、database.version、created_at 分别映射到 organizationId、host、version、projectCreatedAt，保留 name、region、status。时间用 Unix 毫秒，bootMicros 用十进制字符串。
2. 在目标 [Dashboard 的 SSL 配置](https://supabase.com/docs/guides/platform/ssl-enforcement)独立下载 CA，逐字节核对文件摘要。由获准操作者用 `readDirectIdentity({permit,management,certificate,ca,password})` 读取另一份回执。certificate 是来源记录，ca 为原始 PEM，密码只从受控凭据通道注入。禁止从对端提取信任根。两个通道均用 postgres 已有权限；无法读控制信息则停止。不得向应用角色授权。证书轮换后重取两路证据并重审。
3. 在两份原件核对后独立批准业务范围和窗口，将 approved、management、ca 来源记录与 direct 分别按 `lib/hosted-identity.ts` 固定。业务起点不得早于读回，终点不得超过项目创建后 24 小时。只有 `bindHostedIdentity` 联合校验通过才可生成目标。系统标识可能由物理副本共享，不能独立证明归属。
4. SQL 操作者仍须使用精确 Direct 主机、同一 CA 和 verify-full，遇错即停。每个运维事务重新核验系统摘要。安装、开窗及低权限业务同时匹配本次 PostgreSQL 启动时刻。低权限调用依赖已有角色、JWT、项目与 TLS 检查，不查询控制函数。重启即停，恢复或重启后重新取证审批。过期或重启不阻止相同目标执行已冻结的关闭脚本；提交后断连另核目标和闭态。目标漂移时禁止在未知目标上撤权，由管理面按原审批定位并隔离。
