# S3 历史归档首批清理审批清单

J2-B 前向升级与 J2-C1 基础恢复均已通过。核对范围为 `restricted/work/s36-ref-host` 的四件重复启动前系统盘，未修改归档。本清单可用于申请下一轮操作。当前缺少已核验的加密异盘及逐路径恢复回执，四件均保持 **条件待批**。本轮删除、移动、压缩和覆盖各为 0。

## 候选文件及边际释放估计

冻结索引及本机逐件读回的 SHA-256 均为 `92e348cf2faf7e3f5796dc853c48fb9887d83d74e1eb4f4c55f0d9fcfffdd097`。下表的“备份待核”表示同卷目录内有逐字节一致的保留基准，尚无已验证的异盘副本与恢复记录。文件大小按当前路径重新读取。

| 只允许逐件处理的原路径 | 逻辑字节 / 分配字节 | 当前引用 | 备份状态及风险 | 估计实际释放 |
| --- | ---: | --- | --- | ---: |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.DEfhwTEu/os-before.raw` | 12,884,901,888 / 1,943,117,824 | 冻结文件索引、`review-final.log`、历史整树恢复入口 | 备份待核。移除后原审查相对路径需按映射恢复 | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.OjH6HnhU/os-before.raw` | 12,884,901,888 / 1,943,117,824 | 冻结文件索引、`review-followup.log`、历史整树恢复入口 | 备份待核。移除后原审查相对路径需按映射恢复 | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.osbKbA15/os-before.raw` | 12,884,901,888 / 1,943,117,824 | 冻结文件索引、包目录及历史整树恢复入口 | 备份待核。无该路径时完整恢复需先还原 | 0–1,943,117,824 字节 |
| `/Users/xiangsongfei/.codex/local-archives/S3-PAUSED-CHECKPOINT-20261127/restricted/work/s36-ref-host/example-cv-users/.runtime/s36-ref-run-7183381d/r0-final-package.wxUqFabN/os-before.raw` | 12,884,901,888 / 1,943,117,824 | 冻结文件索引、包目录及历史整树恢复入口 | 备份待核。无该路径时完整恢复需先还原 | 0–1,943,117,824 字节 |

J0 的索引与恢复清单保留这些路径；J1 和 J2 的实际本机绑定使用独立 SQL、工具、Worker 和 Stock Storage 输入，未使用这四个 raw 文件。它们仍是历史可恢复路径。四件合计边际释放估计 **0–7,772,471,296 字节**。同卷 APFS 克隆可能共享块，当前分配量只用来估计上界。审批前后分别读取目标卷可用空间，以实际读回报告释放量。 五份 SHA-256 的只读回执为 `example-cv-users/.runtime/s3-s4-joint/J2/archive-4-mirror-readback-20261201T150108Z.sha256`，回执 SHA-256 为 `1f38dea767d6ae8d181ea7173020a13fa40ddcbf8f4423175e233d19ef17337f`。

## 批次分类

| 类别 | 本轮审批口径 |
| --- | --- |
| A 已证明可重建、无独有证据、无后续引用 | 本批无获准候选。历史 `dist` 等待原签署回执与字节复现核对。 |
| B 需要异盘及恢复路径验证 | 上表四件。保留本机同摘要基准 `HXvqJL00/os-before.raw` 和四个包目录中的回执、脚本及其他文件。 |
| C J4/J8 取证保留 | 不同内容的 `root-stage.ext4`、历史 ISO、guest 启动盘及 J4/J8 依赖的历史恢复媒体。等对应真实取证完成或取得验证等效副本后单独列项。 |
| D 长期保留 | 最终 `eVJaE2Hv`、源码和 Git 对象、签署包、冻结 SQL、manifest 与索引、验收报告、STOP／UNKNOWN／BLOCKED 原始回执。C1 本轮双靶和两份备份也保留。 |

## 逐件操作的批准与验证顺序

1. 接入独立物理磁盘。记录设备、卷身份、加密状态和可用空间，确认与归档卷不同。获准后以保留稀疏范围的工具复制保留基准到该盘的 `by-sha256/92e348cf2faf7e3f5796dc853c48fb9887d83d74e1eb4f4c55f0d9fcfffdd097.raw`。
2. 核对原件和异盘副本的逻辑长度、SHA-256 和可读性。卸载后重新挂载，复算副本 SHA-256。附带四行恢复映射，每行保留上表完整原路径、同一异盘目标、逻辑长度、SHA-256 和对应冻结索引。原 manifest 内容保留。
3. 在隔离恢复目录按四条原相对路径逐条复原，验证字节长度和摘要。保存可读回的映射与回执。路径解析、卷、大小或摘要的任何漂移，均保留原件。
4. 把验证回执、卷身份和上表精确路径一起提交批准。批准范围仅为对应普通文件。逐件复核后执行，递归目录、同卷基准及其他镜像不在范围。记录每件结果和卷空间变化。

## J3 / J4 准备建议

J3 先提交 P1 输入异常的最小本机诊断范围，覆盖焦点、键盘、IME、受控值和现有资格边界。保留 J3-BUG-001 为 BLOCKED，等待正式批准。J4 优先明确仍需保留的原始文件证据和恢复关系，为各候选文件建立版本、字节摘要、稳定引用与权限核对清单。J2-C1 的数据和历史元数据已通过，完整业务及文件字节恢复仍需独立验收。Hosted Gate 2 为 NO-GO，正式下载继续为 FORMAL_DOWNLOAD_BLOCKED。

[J2-B 真实报告](J2-B-REAL-ACCEPTANCE.zh.md) · [J2-C1 真实报告](J2-C1-REAL-ACCEPTANCE.zh.md) · [此前归档范围说明](ARCHIVE-SPACE.zh.md)
