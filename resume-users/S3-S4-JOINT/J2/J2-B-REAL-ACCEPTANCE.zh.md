# J2-B 真实闭态前向升级

**J2_B_LEGACY_FORWARD_NATIVE_ACCEPTANCE_PASS**。执行器原始终态 `B_LEGACY_FORWARD_PASS_CLEANED`，运行 `j2-b-db2c459cb22b0f79`，一次。

| 绑定项 | 实际值 |
| --- | --- |
| 执行源码 | `c6a8344a4e2a5c50dab9ef93eefc4eb739902942` |
| Scope | `J2-B-LEGACY-FORWARD-CLOSED` |
| 候选 SHA-256 | `e2983a7bb8b16e32659059700fa3e500482e4e2f76a4e2e515cbda315b2ef4bb` |
| 批准文件 SHA-256 | `9ea208bdfb6415c37b3486480945ccae4225759d97030fe366dd3fc99ca9be92` |
| 原生回执 SHA-256 | `bd2316153d52d08220876d6ff418c620cd8ecf966d3efe243dd05f7e1feb3a3a` |
| 独立目标指纹 | `07f5161cfc98577dcce80d62d3dbca2cb030d4502c8e4eae961c399d310a4321` |
| 冻结 SQL / Worker SHA-256 | `232e19b07b54138eda7547cbbbe6323e6586f80a6309a99c3237dc623aa932b5` / `703e84b57d72270a6019aaf3f45f9bbea6a01982d2958ea275b4695514fd7beb` |
| 目录观察 SQL / 目录策略 SHA-256 | `03953722fb5f68b93af296002650f8a1f3fe683d6cfab7355cdf735b537db6a2` / `f9fbe55fb33b4ac5f507763b38f17c40244e9ccdac5a59e505e307218e30d450` |

- **PASS 安装与身份**。29 份 SQL 按绑定顺序应用，三次同库改名后的指纹一致。先安装 M1–M7 和本地 Auth 桥，再装载旧站夹具。PostgreSQL 17.12、GoTrue 2.198.0 迁移和 Stock Storage 1.98.0 均按冻结输入执行。
- **PASS 目录**。27 个检查点全部匹配固定前值、后值和差异摘要。独立复核重算两份规范快照及 26 份差异，按顺序回放 7,807 条变化，重建的目录与实测最终快照差异为 0。旧文件元数据夹具单步的目录变化为 0。十个 schema 中最终有 259 个索引、497 个约束、1,578 条 ACL 投影、1,356 条有效权限投影、204 条 RLS 策略、3,114 条依赖。事件触发器、逻辑发布和参数 ACL 在冻结范围内无未解释项。
- **PASS 旧数据**。两站 revision 0、Owner mirror、中英文稳定记录键、原建站回执与审计、旧 `jsonb::text` 摘要编码均一致。两套同 asset ID、不同站点的版本限定 PDF 历史元数据和各自操作键均保留。
- **PASS 闭态与退场**。14 项闭态标志全真，临时登录撤销，独立连接确认无活动客户端，PostgreSQL、Storage 及监听退出。正常安装和改名的在途字段均为空。仅在独立关闭成功后清理 B 专用目标；回执和目录文件保留。
- **FAIL / STOP / UNKNOWN** 各 0。真实业务 RPC、Grant、文件字节、外部投递、AI 为 **NOT_RUN**，实际调用 0。B 无备份和恢复步骤。

规范目录 SHA-256 从 `2f3d99f0cf6b4b17b687221103b9c939b21beaf157df375b0737d438130af106` 变为 `65efcbca99fe43b3ef657f675e91166d229eb2d53dfb732111286c180a23fdc8`。允许差异按对象、前后值、SQL 路径及摘要保存，见独立证据目录。

| 计数 | 实际 / 上限 |
| --- | ---: |
| 安装 SQL / 同库改名 | 29/29 · 3/3 |
| 正常观察 / 维护 SQL | 78/80 · 14/16 |
| Storage 健康检查 | 18/60 |
| 退场观察 / 维护 SQL | 2/4 · 1/4 |

最初可用空间 40,431,759,360 字节，最低采样 37,636,304,896 字节，专用目标最高分配采样 1,003,622,400 字节。最后进程存活采样为启动后的 76.031 秒，监测含非执行绑定复检。新增云费为 US$0。

私有证据根为 `example-cv-users/.runtime/s3-s4-joint/J2/`。批准文件 `approval-j2-b-db2c459cb22b0f79.json`，原生回执 `j2-b-db2c459cb22b0f79.json`，独立复核 `j2-b-db2c459cb22b0f79.verified.json`，磁盘采样 `j2-b-db2c459cb22b0f79.disk.json`，完整目录证据 `j2-b-db2c459cb22b0f79-directory-batch/`。[冻结目录合同](DIRECTORY-PREFLIGHT.zh.md)
