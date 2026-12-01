# S3 + S4 联合验收准备

正式基线为 Version 38。本地准备、离线验证与独立审查和各真实运行的审批分开记录。J2-A 已完成首次真实闭态安装，J1-B 已完成首次真实身份、建站与基础资格验收。J2-B 已完成旧库前向升级，J2-C1 已完成基础恢复。J2-C2 完整业务恢复仍待真实验收。Hosted Gate 2 仍为 `HOSTED_GATE_2_NO_GO`，正式下载仍为 `FORMAL_DOWNLOAD_BLOCKED`。

| 批次 | 已准备的候选和证据 | 实际状态 |
| --- | --- | --- |
| J1-A | 原运行 `j1-a-411b44ca619df16a`、源码 `dc69f78`、报告 `fa26783`，九项闭态探针及独立退场，HTTP 33/90、US$0 | `J1_A_CLOSED_NATIVE_ACCEPTANCE_PASS`，本轮未重跑 |
| J1-B | 独立绑定、15 项矩阵、两账号四 Session、Registered Proof、实际站点与 Grant RPC、原键对账与退场程序 | `J1_B_IDENTITY_SITE_GRANT_NATIVE_ACCEPTANCE_PASS`。[15 项结果与独立退场](J1/J1-B-REAL-ACCEPTANCE.zh.md) |
| J2-A | 29 份不可变 SQL、三次同库改名、Stock Storage、14 项闭态目录检查、独立退场 | `J2_A_JOINT_CLOSED_NATIVE_ACCEPTANCE_PASS`。 [运行与逐项回执](J2/REAL-ACCEPTANCE.zh.md) |
| J2-B | 两站原 S3 revision 0、Owner mirror、前置 S4.9 文件和历史引用、原始摘要前后比较 | [B_LEGACY_FORWARD_PASS_CLEANED](J2/J2-B-REAL-ACCEPTANCE.zh.md) |
| J2-C1 | 固定工具及两套靶的基础恢复候选，预置备份摘要、恢复权限和终态观察 | [C1_FOUNDATION_RECOVERY_PASS](J2/J2-C1-REAL-ACCEPTANCE.zh.md) |
| J3 | [输入诊断、测试和人工复验](J3/EDITOR-INPUT.zh.md) · [十模块文本和私人预览候选](J3/NATIVE-CANDIDATE.zh.md) | 本地修复，真实业务 `NOT_RUN` |
| J4 | [私有文件和隔离字节恢复候选](J4/NATIVE-CANDIDATE.zh.md) | 定向合成恢复通过，真实业务 `NOT_RUN` |
| 交付批次 I | [冻结候选与交付清单](BATCH-I-DELIVERY.zh.md) | 待审批 |
| J2-C2 | 文本、文件、历史、发布、Outbox、分享和 AI 账本的合成一致性夹具；真实目录一致点和业务覆盖随 J3–J7 | 联合合成合同离线验证，真实恢复 `NOT_RUN` |

J1-A 的原批准源码、摘要和历史回执保持绑定。复审发现的执行源码与 Worker 工件时间差、Miniflare 间接依赖、超时后仍在运行的请求以及入口状态冲突均已逐项修改，针对 A 的独立复审在提交 `13868ad` 返回无可执行项。联合新增候选继续使用独立审查对应的运行源码。S3.3、S3.4 的已接受证据通过 J1-B 索引复用，原 STOP、UNKNOWN、BLOCKED 和历史 NOT VERIFIED 仍保留。[J1-A 原回执与结论](J1/REAL-ACCEPTANCE.zh.md) · [J1-B 矩阵和批准范围](J1/J1-B-PREFLIGHT.zh.md) · [J2 SQL 与恢复计划](J2/README.zh.md) · [J2-B 和 J2-C1 历史审批候选](J2/NEXT-APPROVAL.zh.md)

## J3 核心文本编辑阻断

Version 38 的 J3-BUG-001 为生产 P1，根因是预览焦点在输入捕获阶段导致受控组件还原旧值。候选改在冒泡阶段更新预览焦点。Chrome 与原生 Safari 的可信键盘和草稿回归均通过。实际 macOS 中文输入法、Safari 系统剪贴板及真实保存待完成。[记录及集中人工步骤](J3/EDITOR-INPUT.zh.md)

J2-C1 两份 877,375 字节备份的原件及 staging 均保持原地。已复制到 FileVault 保护的 Git 忽略私有 J2 证据目录，重新核验 SHA-256 `b83754c509546c952a7f1bd4ddfd77dfd3ccb704f13c489e7df3af0b9aa8dbab` 及访问权限。两套历史目标继续停机。

## 历史归档

旧归档记录约 203.6 GB 逻辑长度，重点旧 worktree 文件分配约 60.60 GB。四个启动前盘副本是第一批精确候选，预计能释放 0–7.77 GB。须先校验独立加密副本和路径映射，然后由用户批准。当前未执行归档修改、迁移或删除。源 Git、签署回执、STOP/UNKNOWN/BLOCKED、原始索引和最终历史包继续保留。[归档空间、候选及独立审批单](J2/ARCHIVE-SPACE.zh.md)
