# Hosted R3 认证建议与验证申请

建议在一套经批准的非生产 Hosted 目标上优先验证 **Direct PostgreSQL 专用登录角色、SCRAM 和完整 TLS 服务端校验**。原证书方案保持原合同，待工单 SU-586468 的技术答复。已连接邮箱截至 2026-12-08 只有收件回执，正式目标继续 BLOCKED。Cloudflare Worker 到资格服务仍使用独立 mTLS。PostgREST 仍在受保护的 Unix Socket 后面，转交原始用户 JWT。

Hosted 验证首选复用原 S3 独立项目 `vellypyadcxkvqftsbrg`。OVH Dev 已取得 Direct TLS 证书链及主机名核验结果。管理面访问恢复、历史保护基线、现有角色及 ACL 核验和写入审批仍待完成。下文的 Free 清点记录适用于目前可见的另一个组织。 [原 S3 Hosted 复用预检](S3-HOSTED-REUSE.zh.md)

| 路径 | 可保留的合同与差异 | 决策 |
| --- | --- | --- |
| 原 Direct 客户端证书 | 由数据库验证客户端身份及 CA，并将证书主体映射为专用登记角色。私钥、源网络、轮换和存量连接退场均需独立核对。 | 保留合同。目标 Free 项目的服务端证书映射配置待供应商确认。 |
| Direct 专用角色与密码 | DB 仍直接验证 `ecv_s3_registration_login`，冻结登记函数、现有原生归因和事务保持一致。密码是可重放的服务凭据。必须用仅该单元可读的独立 Secret、批准的固定来源、严格 TLS、短连接、零共享池、明确停发与原生连接终止补偿。 | 推荐先做非生产 Hosted 验证。源码仍是证书专用，需要对独立密码装配做另一次代码审查，保持默认关闭和显式选择。 |
| 可验证专用服务身份与受限 RPC | 已封存登记只接受精确 `session_user` 和未 `SET ROLE` 的连接。普通 Data API 的 `authenticator`、JWT 有效 role 或通用 `service_role` 无登记权限。保留 R3 HTTPS 接收器和数据库专用直连时可复用现有登记函数。另建数据库可核验的代理身份则须新架构与 SQL 安全审查，证明不可转授、可撤销、服务身份原生归因和原子消费。 | 私有受限服务可承载直连方案。更改数据库登记身份的独立方案暂列备选。 |
| Database Token Access | Public Alpha；支持 Direct 与 Shared Supavisor。令牌在建连时检查，角色规则、时限及来源可单独配置。普通 Direct 存量连接需显式结束。切换 Alpha 会使共享池的口令和令牌连接中断，直连保持打开。 | 仅作非生产研究。套餐可用性、无人值守短令牌发放、账户归因、撤销与池影响待确认。 |

[Supabase 直连说明](https://supabase.com/docs/guides/database/connecting-to-postgres) · [TLS 强制](https://supabase.com/docs/guides/platform/ssl-enforcement) · [来源限制](https://supabase.com/docs/guides/platform/network-restrictions) · [Token Access Alpha](https://supabase.com/docs/guides/platform/database-token-access)

## OVH Dev 实测范围

使用无外网、无宿主端口映射的 Rootless Docker 隔离 PostgreSQL、GoTrue 与 PostgREST。测试专用驱动以 SCRAM 替代原驱动的客户端证书参数，保留服务端 CA、精确 SAN 和入站 mTLS。GoTrue 管理接口仅用于预置三个合成测试账号，业务申请仍使用各自原始 JWT、实际当前 Session、独立 HMAC 与原 R3 登记/消费逻辑。数据库审计见证核对 `session_user`、有效角色、角色切换状态、应用身份、TLS 与 PID。登记角色可执行登记函数，普通 `authenticator`、`service_role` 和登记角色的业务直写均无相应权限。

- 首个合成用户的资格消费已提交，注入应答丢失后依靠原 Proof 键读回 `applied`，重复登录事件只保留一份原键、一份 Grant 和一个私人工作区。第二个用户提交首个用户的 Proof 及访问其草稿均被拒绝。
- 轮换密码后，旧凭据新连接收到 `28P01`，旧连接仍可用。按角色、PID 和此次连接标签终止后旧连接不能继续，轮换后的密码取得另一个用户的正常准入。注销并撤业务 Grant 后，旧 JWT 的资格和草稿 RPC 均拒绝。关闭登记角色登录后，发放失败且无新增登记票据、Grant 或工作区。
- 轮换和终止由本地独立操作身份执行。Hosted 可用网络约束、角色定义与审计可见性、运维精确终止权限、生产发布归因和故障演练均待实测。合成过的签名及凭据保持在隔离环境，业务代码的原证书入口仍是默认合同。 [R3 信任边界](../../../example-cv-users/docs/s3/R3-TRUST-BOUNDARY-ADR.md)

## 正式验证所需授权

1. 核准一个具体的隔离 Hosted 仓库/项目与测试窗口。绑定套餐、目标项目号、数据库版本、Auth issuer/JWKS、可信 CA、精确 DNS 与正式宿主来源地址。确认来源限制适用于 Direct 并同时考虑 IPv4/IPv6 与运维连接。库存、权限和日志校验先于闭态安装。
2. 审查密码装配路径及凭据失窃威胁边界。单独批准测试专用角色、最小 ACL、Secret 种类和保管责任。实时密码保管人不能共享 HMAC 密钥或 DB 管理权限。只有获批运维身份可以停签、将角色改为 NOLOGIN、轮换和终止本角色存量连接。
3. 使用两位合成测试主体，在 Hosted 记录正常资格、原键及数据库原生归因，重测错租户、缺少或过期的 Session、错误 Proof、回执丢失、登记角色欠权与断连。注入失效时先停签和关闭资格入口，再禁新连接、精确终止旧连接、轮换并证明旧凭据失败。保留未完成的原键供对账。独立审查证据后再申请正式合同变更。

## Hosted 项目清点和一次性预检申请

北京时间 2026-12-08，对连接的 Supabase 账户只读清点。可见组织为 **Example CV（Free）**，仅有 `example-cv-cms` 和 `example-cv-users` 两个活跃生产项目，未发现可复用的独立非生产项目或已暂停候选。Supabase Free 的两个活跃项目名额跨账户拥有者或管理员组织计算，当前可见的两个名额已用完。若使用另一个账户或组织，须由实际所有者重新核对其额度和预计费用。 [Supabase Free 账单规则](https://supabase.com/docs/guides/platform/billing-on-supabase)

申请顺序为优先指定已存在、可证明独立的外部 Dev 项目。需要创建时在同一申请中写明组织、套餐、地区、价格与最长保留期限，再单独授权创建。目标中只放合成身份和对象，绑定重新审批的项目标识和 SQL 派生工件。29 段 Dev 闭态证据及生产项目绑定在原处保留。生产角色、生产项目和生产 Auth 状态不用于预检。

| 一次性验证项 | 操作和验收证据 |
| --- | --- |
| 窗口、来源和 TLS | 预先批准发起端固定公网 IPv6 及必要的管理 IPv4/IPv6 CIDR。只对预检项目设置来源限制。核对 Direct DNS SAN、可信 CA 和完整服务端验证。记录授权源成功和非授权源拒绝。验证服务端身份错误会拒绝。 |
| 凭据和角色 | 申请临时专用 `ecv_s3_registration_login`、隔离的 PostgREST 业务连接和独立 HMAC 签名身份。登记仅可调用窄函数，业务连接只转发原始 JWT。核对 ACL、`session_user`、有效角色、角色切换、事务隔离及原生审计记录。 |
| 两账号和原键 | 使用两个合成账户及匿名对照，经真实 Hosted Auth 核对 JWT 与当前 Session。原键签发、原子消费、重复请求、断回执同键核对、跨租户、无效 Proof、过期和已撤销 Session 都要取证。 |
| 轮换及收尾 | 留一个该专用角色的已知存量连接。更换密码后验证旧密码的新连接失败，按角色、PID、连接开始时间和服务标签清退存量连接，验证新密码有效。结束时先停签和闭写，再清退连接、撤临时角色登录和凭据。保留脱敏的角色归因、时间戳、SQLSTATE 和原键结果。 |

一个集中授权件须包含 **目标/费用、创建或复用、临时凭据和 CIDR、写入及故障注入范围、窗口/退出及责任人**。任一生产标识、未批准费用或不完整 TLS 校验出现时取消运行。此次未创建项目、未发放 Hosted 凭据、未执行 Hosted SQL 写入。工单复查仍只有收件回执。 [Supabase 来源限制](https://supabase.com/docs/guides/platform/network-restrictions) · [Direct PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres)
