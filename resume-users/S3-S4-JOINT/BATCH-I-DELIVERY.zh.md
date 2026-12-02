# 批次 I GitHub 交付候选

| 项目 | 冻结值 |
| --- | --- |
| 仓库 | `XiangsongFei/personal-website-template` |
| 正式 main，GitHub 只读回读 | `b8e9bba14d7956653f6246b76689aaf9db4e134b` |
| 第一批候选 HEAD | `80f3e1e1e21cb230f240ecfab3db4ef6de387eef` |
| 本地差异 | 16 个逻辑提交，39 个文件。联合验收驱动、观察 SQL／冻结策略、测试和报告 |
| 生产 Worker 源码、依赖锁、部署配置和业务 SQL 差异 | 0。测试专用 `tests/runtime.mjs` 不进入 Worker 构建 |
| Cloudflare | 纯验收工具及文档交付，候选不要求上传新版本 |
| 推荐 PR 标题 | `test(Users): record and bind J1/J2 native acceptance evidence` |

## PR 描述预案

本批加入 J1-A 联合闭态观察、J1-B 身份／站点／Grant、本机 J2-A 安装、J2-B 旧数据前向升级和 J2-C1 隔离基础恢复的显式审批入口、固定输入、预算、测试及可复查报告。J2-B 的 27 个目录检查点全通过，J2-C1 的预置权限、恢复目录和序列相符。J2-C2、真实端到端业务、Hosted Gate 2、正式下载及 P1 编辑修复另按原任务推进。

真实证据通过脱敏报告索引定位。正式回执、批准文件、私人绝对运行资源、C1 dump 和临时证书／密钥文件留在 Git 忽略目录。J3/J4 及本说明在 `80f3e1e` 之后交付，审批时从冻结提交创建独立交付指针。

## 事后审批与门禁

1. 正式获准后以冻结提交创建独立交付分支。对照届时 main、`git diff --check`、Git 清单及忽略规则，确认仅批准范围，复核私人证据及凭据排除。
2. Push 后建立一个 PR。等待 `Required PR validation gate` 对实际 PR HEAD 完成。GitHub 用户应用工作流使用锁定依赖、TypeScript、构建、Users、S3 离线验证和工作流要求的其他作业。Mac 固定工具及私有输入不成为远端 CI 的实时运行依赖。
3. 请求官方 Codex Code Review。把完成审核、0 待处理 Findings、0 未解决 review threads 和 Required CI 绑到同一最新 HEAD。有修复时更新后复验，再按另批批准 Normal Merge Commit。
4. 记录合并 SHA 及 main 只读回读，记录生产 Version 38 的部署状态。此批的生产 Worker 入口和构建输入相同。

[既有 J1-A](J1/REAL-ACCEPTANCE.zh.md) · [既有 J1-B](J1/J1-B-REAL-ACCEPTANCE.zh.md) · [既有 J2-A](J2/REAL-ACCEPTANCE.zh.md) · [既有 J2-B](J2/J2-B-REAL-ACCEPTANCE.zh.md) · [既有 J2-C1](J2/J2-C1-REAL-ACCEPTANCE.zh.md)
