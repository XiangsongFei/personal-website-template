# J2-C1 真实基础数据库备份与隔离恢复

**J2_C1_FOUNDATION_RECOVERY_NATIVE_ACCEPTANCE_PASS**。执行器原始终态 `C1_FOUNDATION_RECOVERY_PASS`，运行 `j2-c1-899a6be6b343cf5d`，一次。

| 绑定项 | 实际值 |
| --- | --- |
| 执行源码 | `c6a8344a4e2a5c50dab9ef93eefc4eb739902942` |
| Scope | `J2-C1-FOUNDATION-RECOVERY-CLOSED` |
| 候选 SHA-256 | `4078da26099aec53a513ac31d7cb8762a69f0030509727b66384acaf1890347e` |
| 批准文件 SHA-256 | `68fe48d6ef22eaaa0fe69c8c1bf0c42f61c20e729a1dd8778f0407f4f7b71a78` |
| 原生回执 SHA-256 | `250e5b3eb0c9fffa28f0810e521c9c0d0c65bc7df176e885e8b8c7e7bf5cb56b` |
| C1 审批中的前置 B | `j2-b-db2c459cb22b0f79`，回执 SHA-256 `bd2316153d52d08220876d6ff418c620cd8ecf966d3efe243dd05f7e1feb3a3a` |
| 源靶集群/数据库指纹 | `f9c1655287e0be32c3787ec7328a8d289f9e78b594a72b987aa6820b259ed8d0` |
| 恢复靶集群/数据库指纹 | `ad1f1c7d5a5fa678d9b715f6912d6240f4d8e40ee424f47d76a5a37f274fbbe3` |
| 冻结输入 | 与 B 相同的 29 份安装 SQL、Worker、目录观察 SQL 与策略。两靶各安装一次，按绑定顺序完成 |

- **PASS 源端**。27 个目录检查点全部匹配冻结策略，两站 revision 0、Owner mirror、双语稳定键、原回执、审计、旧摘要编码及两组 PDF 历史元数据保全。固定 `pg_dump` 17.12 一次生成 `PGDMP`，877,375 字节。备份后独立目录及序列差异为 0。源靶的独立退场确认后才建立恢复靶，磁盘抽样未出现双 postmaster，出现恢复靶目录的样本均显示源靶已无 socket 和 postmaster PID 文件。
- **PASS 目标准入与恢复**。两靶同数据库名称 `ecv_s49_r02`，实际指纹不同。恢复前比较预置角色、成员、数据库 ACL 和其他全局权限，差异为 0。验证 staging 副本后用固定 `pg_restore` 17.12 执行一次 `--single-transaction --exit-on-error --clean --if-exists`，保留所有权和 ACL。退场后独立重算备份原件和 staging，逐字节相同，SHA-256 均为 `b83754c509546c952a7f1bd4ddfd77dfd3ccb704f13c489e7df3af0b9aa8dbab`。
- **PASS 恢复后核对**。完整目录和权限差异为 0，两站旧数据、原摘要及历史文件元数据一致，14 项闭态为真。源靶与恢复靶的目录 SHA-256 均为 `06014d6ea0eb00b0ffab1f1e2cd94cc495e74e0999304cd531f9586155159727`。唯一纳入的序列 `auth.refresh_tokens_id_seq` 两端均为 `last_value=1`、`is_called=false`。
- **PASS 安全退场**。两靶各自撤销临时登录，独立观察无活动客户端，各自确认 PostgreSQL、Storage 及监听关闭。最终回读无 socket 和 postmaster PID 文件。原件保留在 `/private/tmp/ecv-j2b-pSV2dc/foundation.dump`，staging 保留在 `/private/tmp/ecv-j2a-FMo7BH/restore.dump`。两套停止目标均保留。
- **FAIL / STOP / UNKNOWN** 各 0，在途安装、改名和恢复均已结清。J2-C2 真实完整业务恢复、实际文件字节、全部集群级全局对象备份和生产灾难恢复为 **NOT_RUN**。

| 计数 | 源靶实际 / 上限 | 恢复靶实际 / 上限 |
| --- | ---: | ---: |
| 安装 SQL / 同库改名 | 29/29 · 3/3 | 29/29 · 3/3 |
| 正常观察 / 维护 SQL | 87/88 · 15/16 | 55/56 · 13/16 |
| Storage 健康检查 | 18/60 | 13/60 |
| 退场观察 / 维护 SQL | 2/4 · 1/4 | 2/4 · 1/4 |
| 备份或恢复 | 备份 1/1 | 恢复 1/1 |

最初可用空间 38,072,979,456 字节，最低采样 36,825,296,896 字节，两靶合计分配峰值 2,020,696,064 字节。终态采样为启动后的 113.714 秒，含候选执行前绑定复检。新增云费 US$0。两批前后 Cloudflare 只读回查均为 Version 38 流量 100%，Deployment `68bdf455-3097-45aa-8c13-8fbeac272e83`。GitHub、生产及 Cloudflare 写入为 0。

私有证据根为 `example-cv-users/.runtime/s3-s4-joint/J2/`。批准文件 `approval-j2-c1-899a6be6b343cf5d.json`，原生回执 `j2-c1-899a6be6b343cf5d.json`，独立复核 `j2-c1-899a6be6b343cf5d.verified.json`，磁盘采样 `j2-c1-899a6be6b343cf5d.disk.json`，源和恢复目录分别为 `j2-c1-899a6be6b343cf5d-directory-source/` 与 `j2-c1-899a6be6b343cf5d-directory-restore/`。[J2-B 前置验收](J2-B-REAL-ACCEPTANCE.zh.md)
