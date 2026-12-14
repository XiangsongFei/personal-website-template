# V5 业务私网运行合同

此候选只生成无路由配置。实际创建、安装、窗口和流量分别按目标审批。仓库内 v5-approval.ts 为 null。禁止复用传输实验的项目资料、证书、应用、令牌和定时器。

1. 先冻结新项目的组织、Ref、PG、集群及信任材料。按 #200 原路径复核 SQL 和原生身份。只有该批两个获准试点账户，关闭活动续期、文件、AI 和发布。私人正式产品不安装此建站增量。
2. 在新业务窗口创建独占 ecv-v5-business Tunnel，QUIC，唯一兜底 http_status:404，无路由。逐路独立 CA 签发精确服务主机名的服务端证书和独立客户端证书。三个 HTTP 类型服务仅开 HTTPS，verify_full，127.0.0.1 上 qualification、setup、text 依次 9541、9542、9543。名称为 ecv-v5-business- 加服务名。VPC 服务持有客户端绑定，Worker 不接收证书私钥。分别记录审批值和平台实读。
3. 目标决定增加 vpc。字段见 lib/v5-vpc.ts。accessIssuer 为专属团队 HTTPS 源，aud 属于本次业务应用，ownerHash 为负责人邮箱去首尾空格、小写后 UTF-8 的 SHA-256。Worker 使用自己的 RecoveryState 命名空间、单人 Access、无预览和无 workers.dev。先用无路由闭态版本取得独立平台标识。按本次决定分别构建接收器和 Worker。禁止把实参提交仓库。
4. OVH 仅在另批后安装 /opt/ecv-v5-business 下 root 只读的 business-connector.py 和 cloudflared 2026.12.0 linux-amd64，二进制 SHA-256 为 55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef。单元默认拒绝手启。API 与登记 socket 先就绪，接收器通过三组凭据校验后仅监听回环。管理面先武装独立定时停止。business-window 四个十进制数分别为 ecv-staging 主 PID、启动 ticks、业务起点和本次批准的绝对截止 Unix 毫秒。截止不得晚于单独批准的业务终点或项目到期，预留撤收时间。business-token 仅供该单元。进入业务窗需要 runtime-approved 和 business-approved，禁止 ingress-approved、transport-approved 和 private-approved。
5. workerVersion 取独立实读，业务绑定与直连互斥。生产、直连、探针均无兜底。按固定目标、无路由预检、Access 及服务读回的顺序放行。静态资源内部路由不传 ctx.access，须按 [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) 与[签名断言](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)在真实入口验证。缺少断言或断言不匹配一律不能进入应用。不得记录断言、Cookie 或内容。真实应用仍需自己的 Auth、当前资格和数据库检查。
6. 退场先封外部流量、停建站及资格和写入，保存原键对账。独立停连接器、接收器、登记 socket 和下游进程，核对 PID、端口、连接归零，再按 renderV5 清单撤权和读回。按本次 ID 清除专用域、Worker、Access、命名空间、服务、证书、Tunnel 及运行材料，保存撤收回执。审批、预算或时钟失效即停。身份、密钥、角色和资源不得转交其他项目。
