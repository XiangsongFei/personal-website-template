# S3 + S4 联合验收准备

正式基线为 Version 38。本地准备、离线验证与独立审查和各真实运行的审批分开记录。J2-A 已完成首次真实闭态安装，J1-B 已完成首次真实身份、建站与基础资格验收。J2-B 和 J2-C 仍待真实验收。Hosted Gate 2 仍为 `HOSTED_GATE_2_NO_GO`，正式下载仍为 `FORMAL_DOWNLOAD_BLOCKED`。

| 批次 | 已准备的候选和证据 | 实际状态 |
| --- | --- | --- |
| J1-A | 原运行 `j1-a-411b44ca619df16a`、源码 `dc69f78`、报告 `fa26783`，九项闭态探针及独立退场，HTTP 33/90、US$0 | `J1_A_CLOSED_NATIVE_ACCEPTANCE_PASS`，本轮未重跑 |
| J1-B | 独立绑定、15 项矩阵、两账号四 Session、Registered Proof、实际站点与 Grant RPC、原键对账与退场程序 | `J1_B_IDENTITY_SITE_GRANT_NATIVE_ACCEPTANCE_PASS`。[15 项结果与独立退场](J1/J1-B-REAL-ACCEPTANCE.zh.md) |
| J2-A | 29 份不可变 SQL、三次同库改名、Stock Storage、14 项闭态目录检查、独立退场 | `J2_A_JOINT_CLOSED_NATIVE_ACCEPTANCE_PASS`。 [运行与逐项回执](J2/REAL-ACCEPTANCE.zh.md) |
| J2-B | 两站原 S3 revision 0、Owner mirror、前置 S4.9 文件和历史引用、原始摘要前后比较 | 合成流程离线，真实前向运行 `NOT_RUN` |
| J2-C1 | 固定工具及两套靶的基础恢复候选，预置备份摘要、恢复权限和终态观察 | 离线备份校验，原生隔离恢复 `NOT_RUN` |
| J2-C2 | 文本、文件、历史、发布、Outbox、分享和 AI 账本的合成一致性夹具；真实目录一致点和业务覆盖随 J3–J7 | 联合合成合同离线验证，真实恢复 `NOT_RUN` |

J1-A 的原批准源码、摘要和历史回执保持绑定。复审发现的执行源码与 Worker 工件时间差、Miniflare 间接依赖、超时后仍在运行的请求以及入口状态冲突均已逐项修改，针对 A 的独立复审在提交 `13868ad` 返回无可执行项。联合新增候选继续使用独立审查对应的运行源码。S3.3、S3.4 的已接受证据通过 J1-B 索引复用，原 STOP、UNKNOWN、BLOCKED 和历史 NOT VERIFIED 仍保留。[J1-A 原回执与结论](J1/REAL-ACCEPTANCE.zh.md) · [J1-B 矩阵和批准范围](J1/J1-B-PREFLIGHT.zh.md) · [J2 SQL 与恢复计划](J2/README.zh.md) · [J2-B 和 J2-C1 下一轮审批候选](J2/NEXT-APPROVAL.zh.md)

## J3 核心文本编辑阻断

| 编号 | 优先级 | 状态 | 影响范围及观察 |
| --- | --- | --- | --- |
| J3-BUG-001 | P1 | BLOCKED | 用户在 Version 38 观察到带横线的普通文本输入区域可以点击，但无法正常输入。完整文本编辑及对应生产业务验收待验证。根因未确定，生产门禁关闭只是需要隔离验证的条件 |

在获批的 J3 本地开发中，检查输入组件的 `readOnly` / `disabled`、受控 `value`、`onChange`、键盘、焦点、IME 组合输入、AI 翻译建议、跨模块草稿与业务资格边界。按最小范围复现、修复、回归、独立审查、逻辑提交。保留业务门禁和资格检查。修复纳入 J3 正式批次，经 Push、PR、Required CI、官方 Codex Code Review、获批的 Normal Merge Commit 与 Cloudflare 零流量版本交付。

Chrome 和原生 Safari 都须记录真实键盘输入、粘贴和中文输入法组合输入。验收覆盖全部适用普通文本区域、中英文独立编辑、草稿、实时预览、撤销、未保存状态、Version 38 文案归属及独立保存、真实数据库显式保存及刷新回读、AI 翻译建议不中断输入、换号和跨租户隔离，并验证业务门关闭时本地编辑按原合同可用。程序化填表和合成事件可作为辅助。取得两种浏览器的真实证据之前，保持 P1 / BLOCKED 和对应生产验收未授予。非阻断性 UI 问题继续延期。

## 历史归档

旧归档记录约 203.6 GB 逻辑长度，重点旧 worktree 文件分配约 60.60 GB。四个启动前盘副本是第一批精确候选，预计能释放 0–7.77 GB。须先校验独立加密副本和路径映射，然后由用户批准。当前未执行归档修改、迁移或删除。源 Git、签署回执、STOP/UNKNOWN/BLOCKED、原始索引和最终历史包继续保留。[归档空间、候选及独立审批单](J2/ARCHIVE-SPACE.zh.md)
