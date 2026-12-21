# J5 方案 B 普通素材保留资格复审证据

本目录提供 Rev101 补测的公开脱敏证据。最终通过日志逐字节保留。测试脚本只调整目录定位，首次清理竞态日志仅保留文件名、原行号和错误类型。原始证据与摘要另行私下封存。SHA256SUMS 从这批公开副本的实际字节计算。

| 工件 | 含义 |
| --- | --- |
| `test-retention-isolated.py` | 脱敏后的测试脚本。从仓库路径定位应用，由调用者通过 `--fixture-root` 提供既有的合成 V58 夹具目录。测试逻辑和断言与原件一致。不是随 CI 安装的依赖或生产工具。 |
| `retention-fixture.log` | 最新环境通过 A 解除关联后普通素材仍可复用、B 替换只影响槽位且版本授权不转移、C 项目文本恢复不公开历史专属素材。附跨 Owner、Session、双门禁断言及无残留的清理回执。 |
| `retention-fixture-cleanup-race.log` | 三组授权断言通过后，首次清理检查早于 Docker 异步移除，触发 AssertionError 并退出失败。脱敏日志保留两个原堆栈帧的文件名、原行号及错误类型。修正后的测试脚本采用有界等待，最终日志记载退出 0 及清理成功。 |

如需在另行获准的本机隔离环境重现，使用 `python3 -B test-retention-isolated.py --fixture-root <合成夹具根目录>`。该目录须包含已核验的 `v58-production-integration/` 和 `v58-recovery-execution/`，并复用原有离线 PostgreSQL 17.12 镜像。本次脱敏仅核对命令行参数及断言，未重跑数据库验收。

## 已审核的两层差额

| 层次 | 原始补丁 SHA-256 |
| --- | --- |
| 托管工作区 J5 文件历史桥接 | `1192117dd14b3460c734d0fa4ffc1989d3ecc204cac6c3a66d78612bcf819b8c` |
| 版本绑定的普通素材保留资格 | `ebada0990ff755238208c1f5978905957227a5c28a1dac1dec20f409fe3a9585` |

固定业务基准为 `1d1a96e0532cf1557d7057ba96d5311862e64cfc`。两层保留 V58 业务、签署 dispatcher、Owner/Workspace/Session 与历史/文件双门禁。版本级普通素材资格由签署的上传与封存路径持久记录，关闭槽位关联或恢复项目文本不授予普通资格。

**禁止将 `supabase/candidates/j5-managed-history/install.fixture.psql` 用于生产。** 它要求专用无网络隔离夹具身份、容器内 Unix socket 和明确的夹具标志。生产旧素材证据与白名单、影响范围、正式安装和回退 SQL 均留待另行独立审核与批准。当前生产 V58、V59、门禁及共享状态不在本 PR 操作范围内。

历史 Hosted B01–B06、PR #214 CI 及方案 B 联合隔离测试是既有证据。原 Draft 的 GitHub PR validation 是历史回执。本地脱敏候选的 GitHub CI 尚未运行。
