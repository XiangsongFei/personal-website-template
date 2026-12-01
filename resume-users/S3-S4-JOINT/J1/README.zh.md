# J1-A 空态闭态验收候选

基线为 `b8e9bba14d7956653f6246b76689aaf9db4e134b`。生产保持 Version 38 闭态。J1-A 预演使用合成 I/O，数据库、GoTrue、PostgREST 和实际 Users Worker 真实联动状态为 `NOT_RUN`。J0 结论继续有效。J3-BUG-001 为 P1 / BLOCKED，S3.8 Hosted Gate 2 为 NO-GO，正式下载为 BLOCKED。

## 运行绑定

`example-cv-users/scripts/j1-a/run.mjs --inspect <私有 inputs.json>` 只读校验工具版本、文件摘要、Git 状态、Worker 363 文件构建清单和 SQL 绑定。运行需要 Node 24.22.1，在工具路径和 SQL 信任边界重新检查后输出本机私有摘要。配置和 Text 01 的逐字节副本位于 `example-cv-users/.runtime/s3-s4-joint/J1/`。配置键为 `text` 和 `tools`，后者包含原生 `postgres/initdb/pg_ctl/psql/rest/auth` 的规范绝对路径。复制 Text 01 前后验证 SHA-256 为 `97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175`。来源为 S3.7 独立证据副本中的 `historical/supabase/candidates/s36-text-only/01-text-publication.sql`。该副本可以单独携带到批准的新工作区。既有历史验收脚本保留自己的历史路径。

安装顺序为独占 PostgreSQL 初始化、GoTrue 2.198.0 本机 Auth 基础、M1–M7 的 PG17.12 变体、仅空态本机目标的 issuer/project 绑定，S3.6 Text 01，S4.7 01–03。下面是对应的完整 SQL 摘要。原 M7 用于验证渲染，执行项为同一源码经已审清单双锚定的一次替换结果。Auth 基础绑定二进制和独立运行输入，当前审批不包括 Outbox 02。

| 项 | SHA-256 |
| --- | --- |
| M1 | `da5815f259e5fd9d23f811f12eb6d313e7b9011a0f6afb5b51b25436b9888366` |
| M2 | `0a2e571d435f8301297296e7c07d7db65aef450382e0a2a56e755bf8c0e32ca7` |
| M3 | `c66ec38790f64d0164bd2e60cacae7c7ca4705bfd49089533dd7c7384ce8af08` |
| M4 | `90750c451b2051bd457c29d950e774f9fa324fc385c4d73368a1701e56231704` |
| M5 | `c7c581c7105e8644f1cbf3b8afb4b42b40a89ec3329a47e39ae1566f7833b6e5` |
| M6 | `8301eea2e5f3bcf4aefa7d1cfbf00fd64a86dd74284ac81f8bee235fba64ce6b` |
| M7 原件 | `44cbfa6ef26f681abc1604a29bed4f3f15d884533bec5b3043fe919a397018a6` |
| M7 PG17.12 | `e8407786a504d39c64b912b4c355310a756b57369698d075d40e1f34be6016f6` |
| S3.6 Text 01 | `97b2017168b197ba6d006050717207535b6a56d3dcd5f1116b386313575bb175` |
| S4.7 01 | `c943f33b10bff5733ce1ec4c6f7df15cfaa6eb02c67a0c7803cc0524445a5097` |
| S4.7 02 | `03018cf0d5c31e52244a6742020b67e4b04dc8092ebb88f7ca41c8cab1fb1134` |
| S4.7 03 | `9e7b7f96f1c5fa51f94e486a10d2b22fdb8fed8e5e5a8ef3f80f1cc36580855c` |

原 Registered Proof ADR 保持。M3 实验函数只作为完整安装顺序中的历史源码，在开放任何测试接入前由 M5 替换。A 的测试只生成单次 GoTrue 合成签名材料。M1–M7 由专用非 superuser deployer 安装。受保护读探针前仅授予五个精确读签名的 EXECUTE，移除历史 Text 01 自带的匿名公开函数 ACL，保留原物理 CHECK 和全部业务门。PostgREST 通过专用 Unix socket 暴露 `site_api`，不配置匿名角色，业务探针事务固定 rollback。真实服务身份不足时闭门返回 PT503；A 的无资格身份与闭门同时成立，单独归因 Grant 条件留给后续对应验收。Worker 仅配置合成域名的受限出站代理及一个限定私有读 binding。

## 下一轮真实 A 审批范围

当前只准备审批。获得明确授权后，使用新的运行号 `j1-a-<16 hex>`，为 `--execute <inputs.json> <approval.json> <approval SHA-256>` 提供独立的短期审批回执。回执可在授权后写入私有目录，字段为 `authorization`、`scope`、`bindingSHA`、`run`、`expiresAt`，授权文本取 `APPROVED_TO_START_ONE_LOCAL_REAL_J1_A`，scope 取 `J1-A-EMPTY-CLOSED`。批准须引用最终候选的实际摘要。本轮没有生成该审批回执。

- 单套 macOS ARM64 隔离目标。PG17.12 专用 Unix socket，GoTrue 2.198.0 独占回环，PostgREST 16.6 专用 UDS，Worker 只绑定回环及固定合成配置。两次一次性 `.invalid` 测试账号创建和两次 Worker 登录，独立观察真实签发、会话和刷新账本。建站、保存、Grant、代次、专项资格、Storage、AI、生产或托管写入预算均为零。
- HTTP 硬上限 90。开机与就绪 12（有界 JWKS 八次和健康一次），身份 18（两个直连创建各 1、两次 Worker 登录各最多 6，含出错时防护性退出），闭态读取 48（合成最坏路径 19，含两个 Worker 读的内部 Auth 和 binding/UDS、六个直接 RPC 及原键和负控），独立退出和删除预留 12（有界计划 6）。认证子上限正常 28、清理 4；RPC 24，原键只读 2，均计入 HTTP；独立 SQL 16、清理 SQL 8。业务探针不挪用清理额度。合成最大分支共 48 跳，90 为审批硬上限。
- 观察窗口 15 分钟，独立清理窗口 10 分钟。主运行 1 次，自动重试 0。备用 1 次须另行批准、另用运行号和重新读取候选，且前次必须独立退场并证明无业务派发。费用硬上限 US$0。
- 任一目标、工件、ACL、RLS、缓存、计量或实际链路偏离即 STOP。重复派发、尝试更换 scope、正式服务出站、SQL 非闭态、身份泄漏或未决事务都禁止继续。两条原键请求验证只读闭态拒绝。Auth 创建回执丢失时只从新目标按冻结邮箱读取精确集合，普通创建、登录或业务请求不重派。
- 独立退场先撤私有 RPC 和服务登录权，再关闭 PostgREST。逐人结束 Worker 会话，关 Worker，独立查本次精确合成身份后逐人一次性删除，停止 GoTrue 并吊销临时数据库登录。独立只读连接确认业务及资格闭态、账号、会话、刷新令牌和连接为零，再停 PG 及验证监听消失。验证有缺口保留本轮私有目录和回执。若控制进程非正常消失，保留运行号、私有回执和目标指纹，交由运行审批人针对该目标查明存活进程；禁止自动启动或重放。

## 磁盘与大文件清理准备

J1 新工作树、依赖和构建实测约 0.65 GiB 文件分配量；依赖从锁文件一致的已有安装复制。构建增量按最多 2 GiB 预估，后续 A 预估为 2 GiB（独占 PG、Auth 账本、Worker 私有临时文件和带限请求日志）。启动时要求工作区卷和临时目录卷各至少 8 GiB；正常派发时低于 6 GiB 停止，继续保留清理空间。单套串行运行，无 Docker、UTM 和历史整档复制。

J1-A 的 Text 01、工具与 363 文件 Worker 都不引用 `restricted/work/s36-ref-host/` 的旧 VM、ISO、ext4、raw。清理前把这一结论限于当前 A 候选。4 个同摘要的 `r0-final-package.{DEfhwTEu,OjH6HnhU,osbKbA15,wxUqFabN}/os-before.raw` 每件逻辑 12,884,901,888 字节、分配 1,943,117,824 字节。保留 `HXvqJL00` 的同摘要内容。本机四副本可以在 J1-A 后先经独立异盘校验、路径映射和精确批准再处理，实际回收上限约 7.77 GB、下限 0。APFS 克隆和稀疏块会影响回收。原树和归档在同一卷。

不同摘要的 `root-stage.ext4`、各版 ISO 和启动前后镜像应待 J2 B/C 的实际恢复入口验证。与 J4/J8 原始取证或文件恢复绑定的镜像继续保留至对应验收或已验证等效恢复。最终 `eVJaE2Hv` 包及其签署和校验清单、REF/STOP/UNKNOWN 原始证据、Git 对象和受保护 SQL 长期保留。可在经验证的加密异盘中按内容保存一个副本并逐条可逆映射，保留原始索引。J1-A 没有移动、删除、压缩或覆盖任何历史文件。
