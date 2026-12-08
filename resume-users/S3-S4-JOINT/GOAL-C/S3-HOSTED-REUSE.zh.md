# 原 S3 Hosted 项目复用预检

首选复用原独立验收项目 `example-cv-s3-acceptance`，Project Ref `vellypyadcxkvqftsbrg`，组织 `Example CV S3 Testing`（`hwrahfowwsmukqccyybf`）。2026-11-21 的管理面和数据库证据记录为 Pro、Singapore、Micro、PostgreSQL 17.12。S3.5、S3.6 及 B07 的历史验收和证据按原范围保留。 [S3.6 历史预检](../../../example-cv-users/docs/s3/S3.6-HOSTED-READONLY-2026-11-21.zh.md) · [最终目录和业务证据](../../../example-cv-users/docs/s3/S3.6-HOSTED-FINAL-2026-11-21.zh.md) · [S3.5 PNG 与 B07 边界](../../../example-cv-users/docs/s3/S3.5-PNG-AUTHORIZATION-CANDIDATE.zh.md)

## 当前读回与恢复访问

| 2026-12-08 北京时间 | 结果 |
| --- | --- |
| Supabase 管理面 | 现有连接只列出 `Example CV`，对原组织和项目的详情均返回权限不足。原项目当前套餐、账单、健康、计算规格、PostgreSQL 版本、现有权限和可复用性为 **UNKNOWN**。 |
| 公共 Auth | JWKS 返回 HTTP 200，包含一个 ES256 公钥。真实 Auth Session、验证邮件和业务资格仍待授权验证。 |
| OVH Dev 直连 | 确认 IPv6 可达。系统证书库没有需要的 Supabase CA，校验按预期失败。使用与历史 Dashboard CA 的 DER SHA-256 完全一致的根证书后，TLS 1.3、证书链和准确的 Direct 主机名校验通过，错误主机名被拒绝。该探测在数据库认证前结束，来源白名单、SCRAM 和原生角色仍待验证。 |

1. 用原 S3 登录方式打开项目 Dashboard，核对组织、项目 Ref 和当前状态；在组织 **Billing** 读回套餐、当前费用和下一期账单，在项目 **General** 与 **Database Settings** 核对服务版本、规格和网络。需要时下载项目 CA，记录哈希和日期。 [项目 Dashboard](https://supabase.com/dashboard/project/vellypyadcxkvqftsbrg) · [组织账单](https://supabase.com/dashboard/org/hwrahfowwsmukqccyybf/billing) · [PostgreSQL TLS 校验](https://supabase.com/docs/guides/platform/ssl-enforcement)
2. Codex 的 **设置 → 插件 → Supabase → Connect／重新连接** 进入 OAuth，使用有原 S3 访问权的账号并选择 `Example CV S3 Testing`。支持项目范围的客户端可用 `project_ref=vellypyadcxkvqftsbrg&read_only=true` 限制数据库查询。账单和套餐由原账号从 Dashboard 提供。如果只能用原账号直接查看，由该账号先完成只读清点。Pro 的原组织无需为此次清点升级套餐、扩展生产授权或共享管理凭据。 [插件连接](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt) · [Supabase OAuth 与项目限定](https://supabase.com/docs/guides/ai-tools/mcp) · [组织权限](https://supabase.com/docs/guides/platform/access-control)

## 只读保护基线

- 先在 Dashboard 记录现行 SSL、固定来源限制、Auth 邮件和回调设置、备份时间与 Storage 版本能力。从项目限定的只读连接或经过 CA 与主机名校验的已授权数据库会话读回 `server_version`、已安装迁移、`site_api`、`site_private`、`site_data`、`storage` 的对象、归属、RLS、函数摘要和 ACL。登记与业务角色核对 LOGIN、角色成员关系和实际权限，观察现存历史资格的状态和数量。清点只采集元数据、脱敏摘要与数量。
- 对照最后一次已知历史证据，核对原 Alice/Bob、站点、草稿和发布状态、回执、Outbox 未决历史、B07 资产及其路径与版本。确认变化原因后冻结基线，保留独立证据及适用的恢复点。旧的空项目预检和会要求开启既有业务门的脚本不可直接在复用窗口执行。使用纯 SELECT 或 `BEGIN READ ONLY` 工件，避免历史 CLI `db query --linked` 隐式创建登录角色。
- 评审实际需要的新增/变更 SQL、函数、角色和策略，逐段核对与 40 段封存工件的依赖。保护现有对象与数据，避免重建 schema、全量安装、重置项目和重新启用历史测试身份。任何需动历史业务对象、项目级开关或可能带来新增费用的差额，在执行前单独列明影响、恢复和审批。

## R3 写入审批与最小验收

待批准件需绑定此项目、时间窗、固定 OVH Dev 来源和管理来源 CIDR、用途及写入清单、工件摘要、独立登记与业务角色、临时身份、Secret 保管人、独立恢复与退场负责人。数据库登记函数当前绑定精确原生登录角色，须先读回既有同名角色及依赖，由独立审查确定可否仅对专用角色使用短期 SCRAM。存在其他使用方或角色不匹配时停在闭态。项目级来源限制影响 Direct 和 Pooler，先确认历史依赖、保留授权管理入口及旧配置，任何变更须列入批准件。 [网络限制](https://supabase.com/docs/guides/platform/network-restrictions)

1. 使用两名全新合成账号及匿名对照，验证真实 Hosted Auth 邮件、原始 JWT、当前 Session、独立 HMAC Proof 的发放和原子消费。确认首次工作区初始化、两用户隔离、错绑或过期 Proof 拒绝及丢应答后的同键终态。
2. 使用 TLS `verify-full` 的 Direct 专用 SCRAM 会话核对 `session_user`、有效角色、RLS、真实连接和请求原生归因。确认登记仅能调用批准的窄函数，由独立只读来源复核。禁止用共享 `service_role` 或 Pooler 的中间身份替代登记。
3. 保留一个明确标记的试验连接。轮换后区分旧凭据新连接失败、旧连接仍存及按角色、PID、连接开始时点精确回收后的拒绝。测试撤权和真实 Session 注销。结束先停签与闭写，独立对账，再撤时效凭据、关闭试验登录、核对零残留连接和历史基线。Hosted 尚未执行本批写入，生产证书合同保持原状。

## Storage 的独立准入

**待批准 / NOT_RUN。** 第一条写入链限新合成 Owner、委托写入 Session 和一张 PNG，使用经批准的独立私有 bucket 或经过证明无冲突的隔离资源。精确绑定租约、请求追踪、站点、路径、操作和版本。Owner 拿到许可后只执行一次 create-only 上传。独立见证应把真实 Storage 请求 ID、调用角色、写入事务及已提交注册记录关联，再以另一受限身份读取固定版本，核对字节、SHA-256、MIME 和 Owner，最后 Seal、引用切换和同键对账。跨租户、过期租约和覆盖拒绝通过后才扩展到替换头像、项目 PNG 和双语 PDF。

Hosted 预检须证明日志及数据库足以提供原生事务归因。Storage HTTP 200、ETag 或应用日志单独不足以放行 Seal。Supabase 项目级 S3 access key 可跨所有 bucket 并绕过 RLS，本试验使用现有用户 JWT 与受限租约边界。Supabase 原生 Object Versioning 目前为 Public Alpha，S3 协议暂未实现版本语义。先验证 Hosted HTTP 固定版本和见证能力。若平台要求启用 Alpha、改为不可变对象路径的替代合同或缺少独立提交证据，先记录差额并送审，经批准后才继续。

恢复时分别保全数据库元数据与独立 Storage 字节、版本映射和摘要。先验证同切点的独立恢复靶、关闭资格初态、经新 Auth Session 重新准入、原键和 Owner 跨租户边界。原 S3 项目及 B07 证据是保留基线。恢复靶若需要新费用须单独批准，不能把原项目当成恢复靶。 [Storage 版本能力](https://supabase.com/docs/guides/storage/buckets/object-versioning) · [Storage 身份与 RLS](https://supabase.com/docs/guides/storage/s3/authentication) · [备份范围](https://supabase.com/docs/guides/platform/backups)
