# J2-A 首次真实本机联合闭态安装

**J2_A_JOINT_CLOSED_NATIVE_ACCEPTANCE_PASS**。唯一一次获批运行 `j2-a-1791653c75e2d24a` 于 2026-12-01 21:18:00（上海时间）创建运行回执。29 份冻结业务 SQL 全部确认，14 项闭态目录检查通过，独立退场通过。原生控制器结果为 `A_EMPTY_CLOSED_PASS_CLEANED`，退出码 0。J2-A 以新集群和空业务数据为前置，J1-B 真实验收此前和本轮均为 `NOT_RUN`。

## 批准与证据绑定

| 绑定项目 | 值 |
| --- | --- |
| 批准源码 HEAD | `cfd4df7de86a3fa24c7b13809980e954b9d5abc1` |
| 范围 | `J2-A-EMPTY-JOINT-CLOSED` |
| 候选 SHA-256 | `3930fc2c794d52510264a3bdc6f00365b84e7529bb981d056d3f923f419e650e` |
| 独立批准文件 SHA-256 | `7970d5d97dd805a7b18eeec65e86beff9e2737a97539df39e0aa470e0fa762a3` |
| 安装计划 SHA-256 | `232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5` |
| M7 原件 SHA-256 | `44cbfa6ef26f681abc1604a29bed4f3f15d884533bec5b3043fe919a397018a6` |
| Worker 工件 SHA-256 | `703e84b57d72270a6019aaf3f45f9bbea6a01982d2958ea275b4695514fd7beb`，363 文件 |
| Stock Storage 完整安装输入 SHA-256 | `deefa96d16db3625b1d2c3a40c5f8f59046470b6800755c709c77fe8ae0574a4`，88,442 条文件记录 |
| 真实回执 SHA-256 | `86b661078701dba1ebb0db1cca336101830472dcb882fcfb0a68f3591650d6fc` |
| 真实时间线 SHA-256 | `0f434078a137efad346c6c0871206f7cd999f87b4cc53fe3c2b4cb9ba6b05e81` |
| 磁盘采样 SHA-256 | `793807854a8941cb5dc584ce4b86c1359218420f5505230ce7d4bb48a828c0ed` |

启动前 `--inspect` 产物与已审候选完全一致，工作树干净。PostgreSQL、initdb、pg_ctl 和 psql 均为 17.12，GoTrue 为 2.198.0，Stock Storage 为 1.98.0 且使用 Node 26.13.1。GoTrue 只执行原生迁移。验收进程为本机专用目标，没有启动 PostgREST、Worker 或浏览器业务链。证据保存在 Git 忽略的 `example-cv-users/.runtime/s3-s4-joint/J2/`，文件以前述运行号命名。

## 同库改名与 Stock Storage

专用 PostgreSQL 以私有 Unix socket 启动，TCP 监听关闭。控制器核对本次运行 ID、socket、会话身份、控制系统标识与数据库 OID 的组合指纹。四次从时间线采到的数据库名使用同一组合指纹 `f2c9d799462a0249e5db44adbf9f49c49d0557a38db2a1f24c57032d309f0d2d`。三次改名前确认无其他数据库客户端，改名后重新核对运行和数据库身份。

| 顺序 | 实际改名 | 改名前已确认检查点 | 改名后证据 |
| --- | --- | --- | --- |
| 1 | `postgres` → `ecv_s49_r02` | S4.7 03 | 新名和同一指纹已采到，继续 S4.9 |
| 2 | `ecv_s49_r02` → `ecv_s411_local` | S4.10 01 | 新名和同一指纹已采到，继续 S4.11 |
| 3 | `ecv_s411_local` → `ecv_s49_r02` | S4.11 04 | 返回原别名及同一指纹已采到，继续 SHARE 和 AI |

第三次改名的瞬时待确认标记位于两次采样之间。时间线保留改名前后的别名、检查点和指纹。终态两种待确认字段均为 `null`。

S4.9 02 之后、03 之前完成 `stock-storage-schema`。Stock Storage 用专用低权限登录，仅在回环地址执行 `/status` 就绪检查。14 次就绪计量包含检查监听归属；成功条件包含 HTTP 200。其后只读检查确认迁移账本存在记录，原生对象与 bucket 均为空，两个原生目录表已开启 RLS。控制器先停止 Storage，确认回环监听关闭，再执行 S4.9 03。私有绑定包含 81 个原生迁移源文件的摘要。实跑回执保留账本非空这一布尔结果。

## 联合目录与闭态

以下 14 项来自真实数据库的最终只读观察，全部为 `true`。

| 检查项 | 实际确认 |
| --- | --- |
| `business` | 业务及 proof verifier 关闭。原身份、权限和 Registered Proof 合同以 M1–M7、原生 Auth 及本机闭态桥安装 |
| `textOutbox` | 文字写入、公开读取、Outbox 和分区文本运行门关闭 |
| `files` | 文件运行门关闭，文件资格、Permit、Verifier 和引用候选安装 |
| `history` | 历史读取与联合资格关闭 |
| `publication` | 发布运行门关闭 |
| `share` | SHARE Owner 和 Reader 双门关闭 |
| `ai` | AI 运行门关闭，AI 资格与收据候选安装 |
| `objects` | 八个具名业务表按目录对象解析成功 |
| `functions` | 五个具名联合 RPC 签名按目录对象解析成功 |
| `rls` | `site_data`、`site_private` 中的全部普通及分区表均 ENABLE / FORCE RLS，达到目录数量门槛 |
| `acl` | 普通 API 角色无法执行 `site_api` 中的函数，匿名公开文本读取被撤销 |
| `ordinaryDataAcl` | 普通 API 角色在两处业务 schema 无底表和列级业务权限 |
| `storage` | 对象为空，bucket 范围受限，普通角色无 UPDATE / DELETE，原生两表 RLS 与对象策略满足门槛 |
| `dataScope` | Auth 账号和会话、站点、Grant、proof 代次、原生运行与引导 scope、Outbox、发布与分享资格及 AI 收据均为空 |

表、索引、约束、函数及模块间依赖以逐份 SQL 提交及各安装脚本内置守卫为证。终态回执保留上述具名目录、权限和业务闭态检查。逐个索引、约束和其他内部 schema 全量 ACL 的独立明细快照为 `NOT_RUN`。

## 预算与独立退场

| 计量 | 实际 | 上限 | 剩余 |
| --- | ---: | ---: | ---: |
| 主运行 | 1 | 1 | 0 |
| 冻结业务安装 SQL | 29 | 29 | 0 |
| 同库改名 | 3 | 3 | 0 |
| 正常维护 SQL | 12 | 16 | 4 |
| 正常观察 SQL | 46 | 56 | 10 |
| Stock Storage 就绪 HTTP 计量 | 14 | 60 | 46 |
| 退场维护 SQL | 1 | 4 | 3 |
| 退场只读 SQL | 2 | 4 | 2 |

批准窗口为主运行 15 分钟、独立退场 10 分钟。从外部监测启动至控制器结束约 56.84 秒。自动重派和备用运行均为 0。创建 Auth 账号、业务 RPC、签发 Grant、文件对象写入、发布、分享、AI 调用及新增云资源和费用均为 0。

退场先停专用 Storage，撤销五个临时数据库登录，再经独立只读会话复核数据库指纹、无其他客户端及五个角色均无登录权。控制器确认 PostgreSQL 已停、Unix socket 消失、Storage 回环监听关闭后清理本次专用目标。外层观察再次确认控制进程已退出，目标目录已消失。退场检查无失败。

启动时工作区与临时目录可用空间均为 38.509 GiB。36 次采样的最低可用空间为 37.942 GiB，结束为 41.178 GiB。21 次目标目录采样的最大文件分配量为 949.742 MiB。启动 8 GiB 和正常派发 6 GiB 的阈值均未触及。保留历史归档和四个候选，未启动 Docker 或 UTM，未执行归档迁移、压缩或删除。

## 结果和 J1-B 后续审批

- **PASS**　J2-A 批准范围内的 29 份 SQL、三次同库改名、Stock Storage 空态前置、14 项联合闭态与独立退场。
- **FAIL / STOP / UNKNOWN**　本次运行无此类结果。
- **NOT_RUN**　J1-B、J2-B、J2-C1、C2 真实运行，以及真实建站、Grant、文字编辑、文件对象写入、历史恢复、发布、分享、AI、Worker 业务链和浏览器验收。Version 38 保持正式基线，J3-BUG-001 保持 P1 / BLOCKED，Hosted Gate 2 仍为 NO-GO，正式下载保持 `FORMAL_DOWNLOAD_BLOCKED`。

J1-B 的审批候选 HEAD 为 `cfd4df7de86a3fa24c7b13809980e954b9d5abc1`，完整绑定 SHA-256 为 `0ecaf1764e1a07693d61eee3e94d91fb14994ef55f4dfe916e472887ca3dd510`，Worker 工件 SHA-256 为 `703e84b57d72270a6019aaf3f45f9bbea6a01982d2958ea275b4695514fd7beb`。私有候选为 `example-cv-users/.runtime/s3-s4-joint/J1/binding-j1-b-cfd4df7.KQ4Q5K`，其中含三个建议原键。报告提交为文档更新，候选继续绑定上述已审 HEAD。

- 正常上限为就绪 HTTP 9、Auth HTTP 18、RPC HTTP 36、SQL 42、Grant 5 和原键只读 4。独立退场预留 Auth HTTP 8、SQL 12 和原键只读 3。HTTP 合计上限 71，真实用量尚无。
- 目标为 PostgreSQL 17.12 专用 Unix socket、GoTrue 2.198.0 仅回环、PostgREST 16.6 专用 Unix socket。只允许两名合成账号、四个 Session、两个站点、一个隔离业务门及对应资格、注册票据、四次 Grant 签发和一次撤销、原键及退场所需写入。文字保存、Storage、发布、分享和 AI 预算均为 0。
- 正常 15 分钟、独立退场 10 分钟，独立授权一次，自动重派 0。任一绑定、身份、响应归因、隔离或预算偏离即停止，保留精确未决键并独立读回。退场缺口保留本次隔离目标。批准使用 `APPROVED_TO_START_ONE_LOCAL_REAL_J1_B`，绑定 `J1-B-IDENTITY-SITE-GRANT`、新运行 ID、过期时间、三个原键及独立文件 SHA-256。15 项探针和对照已逐项记录。[J1-B 矩阵及独立审批范围](../J1/J1-B-PREFLIGHT.zh.md)

## 29 份 SQL 的真实回执

按照最终回执中已确认的检查点顺序列出。原生 Auth、本机闭态 Auth bridge、Stock Storage 和最终目录观察为额外检查点。

| 顺序 | 冻结 SQL 相对路径 | 安装身份与数据库 | SHA-256 | 实际 |
| ---: | --- | --- | --- | --- |
| 1 | `supabase/migrations/20261107180504_s3_security_foundation.sql` | `postgres` @ `postgres` | `da5815f259e5fd9d23f811f12eb6d313e7b9011a0f6afb5b51b25436b9888366` | PASS |
| 2 | `supabase/migrations/20261107180505_s3_site_foundation.sql` | `postgres` @ `postgres` | `0a2e571d435f8301297296e7c07d7db65aef450382e0a2a56e755bf8c0e32ca7` | PASS |
| 3 | `supabase/migrations/20261109104800_s3_business_grants.sql` | `postgres` @ `postgres` | `c66ec38790f64d0164bd2e60cacae7c7ca4705bfd49089533dd7c7384ce8af08` | PASS |
| 4 | `supabase/migrations/20261109104802_s3_create_site_commands.sql` | `postgres` @ `postgres` | `90750c451b2051bd457c29d950e774f9fa324fc385c4d73368a1701e56231704` | PASS |
| 5 | `supabase/migrations/20261110183047_s3_registered_business_proofs.sql` | `postgres` @ `postgres` | `c7c581c7105e8644f1cbf3b8afb4b42b40a89ec3329a47e39ae1566f7833b6e5` | PASS |
| 6 | `supabase/migrations/20261111045534_s3_closed_service_roles.sql` | `postgres` @ `postgres` | `8301eea2e5f3bcf4aefa7d1cfbf00fd64a86dd74284ac81f8bee235fba64ce6b` | PASS |
| 7 | `supabase/migrations/20261111045535_s3_private_service_identity.sql（PG17.12 派生）` | `postgres` @ `postgres` | `e8407786a504d39c64b912b4c355310a756b57369698d075d40e1f34be6016f6` | PASS |
| 8 | `s36-text-only/01-text-publication.sql` | `postgres` @ `postgres` | `97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175` | PASS |
| 9 | `s36-text-only/02-text-outbox.sql` | `postgres` @ `postgres` | `c6747937f2ea3624b246eea3d004b8f4142f02d52861e9e8a4476aecb38a2d88` | PASS |
| 10 | `supabase/candidates/s47/01-resume-text.sql` | `postgres` @ `postgres` | `c943f33b10bff5733ce1ec4c6f7df15cfaa6eb02c67a0c7803cc0524445a5097` | PASS |
| 11 | `supabase/candidates/s47/02-repeatable-text.sql` | `postgres` @ `postgres` | `03018cf0d5c31e52244a6742020b67e4b04dc8092ebb88f7ca41c8cab1fb1134` | PASS |
| 12 | `supabase/candidates/s47/03-introduction-receipt.sql` | `postgres` @ `postgres` | `9e7b7f96f1c5fa51f94e486a10d2b22fdb8fed8e5e5a8ef3f80f1cc36580855c` | PASS |
| 13 | `supabase/candidates/s49/01-private-assets-closed.sql` | `supabase_admin` @ `ecv_s49_r02` | `0b264d419da84c566de74caecdfdcff152ffed43eed77146a104d35876851a7e` | PASS |
| 14 | `supabase/candidates/s49/02-native-binding-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `5ea7d7b026d1e211809d8a533b6dd3ed3bf6cf69fe1065af5ab8e7dba2b8d09f` | PASS |
| 15 | `supabase/candidates/s49/03-native-storage-policy-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `ea4bd2a10a851de081af39e104ae917d6e0cb27e073a8e7ecbedfc4458aef946` | PASS |
| 16 | `supabase/candidates/s49/04-owner-repository-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `2d476d46c074f30056bdbcb3da9bf8cabbd78fcc0d78b9c72dda24b44259d6fe` | PASS |
| 17 | `supabase/candidates/s49/05-verifier-seal-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `4103f84ed64d2535f99773b7793253b87adad3c094c2c900c325a4c26a6e0ad3` | PASS |
| 18 | `supabase/candidates/s49/06-owner-read-reference-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `1582058d04637027e76dbee3168500ecc423ecabe9e48d04dab75f8de668a579` | PASS |
| 19 | `supabase/candidates/s49/07-grant-bootstrap-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `3b0364d3a34a0c06648fcb5f3fb9abb665277ef80b75eeda75fc0c31bc3284b1` | PASS |
| 20 | `supabase/candidates/s49/08-private-text-bridge-review.sql` | `supabase_admin` @ `ecv_s49_r02` | `786cbb0a81a5e4381a24f6d0b4b7edd97ee72e9a9bef9db5a051b955a6273e3f` | PASS |
| 21 | `supabase/candidates/s410/01-owner-history-read.sql` | `supabase_admin` @ `ecv_s49_r02` | `358885b978995bb818b970255e9e6f78a9d00b2547f7b9013a177d2faba48ac6` | PASS |
| 22 | `supabase/candidates/s411/01-closed-publication-basis.sql` | `supabase_admin` @ `ecv_s411_local` | `6253da02c01791f80e5287671d71a330eec13f77558ac54a007fa55e5a366a51` | PASS |
| 23 | `supabase/candidates/s411/02-closed-publication-transaction.sql` | `supabase_admin` @ `ecv_s411_local` | `46c3005d44e6c557495629fa8a329c6396afad48739a20cb9d1744c21713c606` | PASS |
| 24 | `supabase/candidates/s411/03-closed-publication-projection.sql` | `supabase_admin` @ `ecv_s411_local` | `5b8189d07ae4213d81416e8f09f4706f7627ca07a88fee7a728ef48f7d662451` | PASS |
| 25 | `supabase/candidates/s411/04-closed-publication-history.sql` | `supabase_admin` @ `ecv_s411_local` | `1ee80102b755147ecbe4f2bb7ae833d0bdfc7900e44f4e5c7b81f1fdd919df99` | PASS |
| 26 | `supabase/candidates/s411-share/01-closed-share.sql` | `supabase_admin` @ `ecv_s49_r02` | `120d9495933897e7eade9c0f578d3920fe1d0adc6fb4179e17e8ca830207ba53` | PASS |
| 27 | `supabase/candidates/s411-share/02-closed-storage-read.sql` | `supabase_admin` @ `ecv_s49_r02` | `851322814be1ab315e2e117ab3c966ed58ac933600e6945aa344c04ae55d6ecf` | PASS |
| 28 | `supabase/candidates/s411-share/03-closed-history-events.sql` | `supabase_admin` @ `ecv_s49_r02` | `c6005535b005c2c4babd4d2dc0ac7dbf861bb18741019e0670a8bb24e8c1db86` | PASS |
| 29 | `supabase/candidates/s412/01-closed-ai-admission.sql` | `supabase_admin` @ `ecv_s49_r02` | `cc50f01d3a501db53127482f094fbb68bbd67f2f411d4457cdd579bf05c94a54` | PASS |
