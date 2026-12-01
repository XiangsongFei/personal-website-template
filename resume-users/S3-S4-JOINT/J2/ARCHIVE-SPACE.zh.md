# S3 历史归档清理评估

本轮只读。历史归档为 `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127`。归档 `archive-build.json` 记录 203,565,328,497 字节逻辑长度，格式为同卷 FileVault 保护的 APFS 克隆目录。`archive-verification.json` 记录了 Git 恢复验证和 S3.7 独立包 423 项验证。全树的独占物理空间及边际可回收量依然未知。本轮复用这两份 manifest、既有索引和 `excluded-paths.jsonl`，对指定分项使用 `du` 和 `stat`。四个候选的内容摘要沿用冻结索引，尚未做新的内容校验。

## 现有占用与依赖

| 分项 | 文件分配量 | 当前依赖与处理条件 |
| --- | ---: | --- |
| `restricted/work/s36-ref-host` | 59,180,320 KiB（60.60 GB） | 历史 worktree 副本，其中 Users `.runtime` 59,145,552 KiB。保留源码、Git 路径映射、恢复脚本和 receipts |
| Users `dist` | 7,424 KiB | 历史构建。构建可重跑，历史 digest 能否逐字节复现、原签署是否引用仍需核对。暂保留 |
| Users `node_modules`、`.next` | 此旧 worktree 归档中无对应目录 | 冻结排除表有记录。当前 Stock Storage 依赖位于另一个 S4.9 worktree，J2-A 正在使用该工具链 |
| `guest` 裸盘及 ISO | 2,863,456 KiB | 历史 UTM 环境中的磁盘和启动介质。用户级 UTM 虚拟机仍处于保留范围 |
| 最大已定位单件 | `root-stage.ext4` 各约 2.683 GB 分配量 | 多个版本的历史数据库/运行环境。内容不同的版本需保留或做加密异盘恢复验证 |
| `os-source` | 602,096 KiB | Ubuntu 镜像、上游签名和校验链。上游是否仍提供完全相同字节需单独校验 |
| `postgres-arm64.tar` | 365,354,496 字节逻辑与分配量 | 历史容器镜像来源保存，J1-B/首批 J2 不直接使用。历史版本可用性和回执依赖仍待确认 |
| Docker Volume、原生历史 PG 数据目录 | 本轮没有独立可信的物理测量 | 归档库存描述 Docker Volume 保留在原环境。数据库内容可能也在 VM 镜像内，避免重复计数 |
| `receipts`、`restricted/git-common`、`restricted/supplement` | 1,184 / 48,872 / 6,168 KiB | 停止回执、签署索引、可恢复 Git 对象、冻结 SQL 和历史证据，长期保留 |

归档 `worktrees.txt` 指向原 `s36-ref-host` 工作树，复验发现该树仍存在。此次联合 worktree 的实际入口和本机工具路径不指向旧 VM、ISO、ext4 或 raw。J2-A 仍使用 S3.7 独立包的 Text 01 和 Outbox 02 私有副本，冻结原件持续保留。历史恢复指南保留对整个 `s36-ref-host` 的引用。`file-index.jsonl` 保留每个候选的原路径及 SHA-256，部分历史脚本依赖相关包的相对路径，所以任何候选移除前都须验证该具体路径可以从可靠副本复原。

## 分类和节点

| 类别 | 条件 |
| --- | --- |
| A | 已核对范围没有达到 J0 后即可删除条件的大项。当前可承诺释放 0 字节 |
| B | 以下四个同摘要的 `os-before.raw` 优先核对。最早可在独立异盘校验、逐路径可逆映射测试及用户批准后处理。如果恢复关系仍未确认，等 J2 前向升级和相应恢复验证完成。历史 Users `dist` 先核对完整构建回执与复现方式，暂不上审批单 |
| C | 不同摘要的 `os-before.raw`、`root-stage.ext4`、原据引用的 ISO、guest 裸盘在 J4/J8 对应的真实恢复与证据验收完成后再评估 |
| D | 源码、Git 对象、原始 manifest、签署包、报告、STOP / UNKNOWN / BLOCKED 回执、最终 `eVJaE2Hv` 和同摘要基准 `HXvqJL00`。计划长期保留 |
| E | 与旧恢复脚本关系尚未确认的 ISO、PostgreSQL tar、运行源或历史构建保留。未确认缓存候选 |

## 首批精确审批单

四个文件是旧运行的启动前系统盘。每件逻辑 12,884,901,888 字节，文件分配 3,795,152 个 512 字节块，即 1,943,117,824 字节。冻结索引中的共同 SHA-256 为 `92e348cf2faf7e3f5796dc853c48fb9887d83d74e1eb4f4c55f0d9fcfffdd097`。历史证据的原字节靠校验留存副本复原，重新构建的相似系统盘无法替代原字节。每项候选的删除风险均为历史路径断开或可恢复副本不足。已确认路径、独立副本和恢复映射前都保留。

| 准确候选路径 | 预计释放范围 |
| --- | ---: |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.DEfhwTEu/os-before.raw` | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.OjH6HnhU/os-before.raw` | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.osbKbA15/os-before.raw` | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.wxUqFabN/os-before.raw` | 0–1,943,117,824 字节 |

合计 **0–7,772,471,296 字节（0–7.77 GB）**。各归档项 inode 不同且硬链接计数均为 1。档案本身为同卷 APFS 克隆，个别原工作树对应文件虽有 12 GiB 逻辑长度，却报告 0 已分配块。同卷文件以及仅有逻辑长度的占位都不作为异盘可靠副本。真实回收取决于 APFS 共享分配，低至 0 字节。

第一批只请求以上四个普通文件的逐路径批准。批准材料包含每条原路径、逻辑尺寸、摘要、快照索引、当前引用和明确的保留项。先把 `HXvqJL00/os-before.raw` 以支持稀疏文件的方式复制到有足够空间的加密异盘，使用原 manifest 对基准及目标逐件验 SHA-256，卸载后重新挂载并读回。用单独的小型索引验证四条历史路径均能从基准内容恢复，同时保留原 manifest 和 STOP 等签署材料。独立校验和映射通过后再请求精确批准。在批准操作前后测量同卷可用空间；每项核对路径和标识，任何漂移都停止。本轮没有写入外置盘、变动归档或生成新的全量备份。

长期可保留精简证据归档。将源 Git bundle、冻结 SQL、原始 manifest、签署包、回执和报告与四个原路径的映射作为索引。不可替代的大文件按摘要保存到异盘加密冷备，附可重新装载并逐条校验的恢复记录；原路径及历史结论继续可追溯。不同摘要的最终包和原始证据需要独立保存。
