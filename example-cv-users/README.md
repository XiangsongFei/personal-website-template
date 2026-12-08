# Example CV Users

> **2026-11-07 生产状态补充：** S2已在 `https://admin.example-cv.com` 运行；旧CMS入口为独立的 `cms-admin.example-cv.com`。下方“尚未提交、部署”及旧构建说明保留为历史阶段记录。
>
> 当前生产基线、分版本验收及开放风险统一见[生产上线结项记录](docs/S2-PRODUCTION-CLOSEOUT-2026-11-07.md)。源码的 `disabled / UNVERIFIED` 是安全默认值，不代表当前生产模式；历史PASS不转移为Version 9完整生产回归。

S2 普通用户账户应用，与同仓库的 `resume-admin/` 并列。独立使用 Vinext、Cloudflare Workers、Supabase Auth 和 SQLite Durable Object。目标入口为 `https://admin.example-cv.com`；旧 CMS 未来保留在独立的 `cms-admin.example-cv.com`，仍使用原项目和权限。

**S2 本地开发及五项核心真实验收已完成。尚未提交、部署或切换正式入口。** 当前发布配置保持 `USERS_MODE=disabled`。本地真实验收不能代替未来正式域名及托管 Worker/DO 验收。

## 本地启动

使用已锁定的 Node **24.22.1**，不升级依赖。进入本包，确认 `node --version`，按锁文件安装依赖后运行：

```sh
npm ci
npm run dev
```

打开 `http://localhost:8795/`。运行器先构建本包，再启动本地 workerd、SQLite DO 和无网络回退的合成 Auth；不读取 `.env`/`.dev.vars`，不连接真实 Supabase，不发送邮件。没有热更新，修改后需停止再启动。

仅使用 `example.invalid` 合成邮箱，在本机页面设置演示密码。合成验证码和预置账号用法见 `tests/auth-fixture.mjs`；它们不是任何真实用户的凭据。勿向本地演示页输入真实密码或验证码。Safari 会话检查应使用另行批准的可信 HTTPS，不能将 HTTP 回环行为当作生产 TLS 验证。

### OVH Dev 私网 HTTPS 预览

在 OVH Dev 仓库根目录，用已锁定的 Node 构建并启动。首次运行生成一个 30 天有效、约束在回环地址的专用 CA 和服务器证书。轮换时先停掉两个预览服务，再移走 `.runtime/dev-preview` 内的 `ca.pem`、`server.pem` 和 `server.key`，重新生成并核对新指纹。

```sh
bash example-cv-users/scripts/dev-preview-tls.sh
npm --prefix example-cv-users run build
systemd-run --user --unit=ecv-dev-users-https --property=SuccessExitStatus=143 \
  --working-directory="$PWD/example-cv-users" \
  "$(command -v node)" scripts/dev-preview.mjs
```

CMS 使用独立合成数据库。需要时从仓库根目录启动，它会检查 Rootless Docker 的本地 Unix Socket、创建临时 Supabase 项目，并将浏览器请求转发到该项目。启动日志给出只读权限为 `0600` 的合成登录文件路径。CMS 预览用于登录、导航与数据读取，依赖 CMS Worker 的写入接口另走原集成测试。

```sh
systemd-run --user --unit=ecv-dev-cms-https --working-directory="$PWD" \
  --setenv=DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock" --setenv=PATH="$PATH" \
  --property=TimeoutStopSec=180s "$(command -v node)" resume-admin/tests/rls-runtime/dev-preview.mjs
```

在浏览器所在的电脑运行以下 SSH 转发，并通过同一个 SSH 入口复制公开的 `ca.pem`。用 `openssl x509 -in ca.pem -noout -fingerprint -sha256` 对照服务端生成时的指纹后，在该电脑的浏览器信任库信任这张预览 CA。每次轮换时移除旧 CA。服务器私钥留在 OVH Dev。

```sh
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:8787:127.0.0.1:8787 -L 127.0.0.1:4174:127.0.0.1:4174 ecv-dev-ovh-sgp-01
```

- 普通用户入口 `https://127.0.0.1:8787/login`，使用 `tests/auth-fixture.mjs` 的合成账号。该预览中的认证数据随进程重启清空，文本保存验证使用下方独立夹具。
- CMS 入口 `https://localhost:4174/`，使用启动日志所指的合成账号文件。
- `journalctl --user -u ecv-dev-users-https -u ecv-dev-cms-https -n 30` 查看启动状态。
- `systemctl --user stop ecv-dev-users-https ecv-dev-cms-https` 停止。CMS 停止时按现有所有权清单清理临时 Supabase 项目。普通用户预览从构建目录读取静态文件，重建前先停止服务，构建完成后再启动。

预览边界可在本包用 `node --test tests/local-https.test.mjs` 验证。V40 双语表单可用 `node tests/browser/rehearse-s47-delegated.mjs` 验证，需设置 `S47_PLAYWRIGHT_MODULE` 为已安装的 Playwright 模块路径。可用 `S47_CHROMIUM_PATH` 指定 Chromium，并用 `S47_VERIFY_FIREFOX=1` 加做另一浏览器读回。此流程使用内存 RPC 夹具。

退出演示会话后，在原终端输入 `stop`，等待 `Local runtime stopped`；分别确认进程退出与对应端口释放。不按进程名批量停止其他服务。

```sh
npm run build
npm run typecheck
npm test
```

测试使用本地 workerd 与合成上游，不需要真实账户或云端资源。`npm test` 会构建并运行包含 18 秒超时和停止超时场景的测试。

## 页面

`/` → `/login`；`/register`、`/verify-email`、`/forgot-password`、`/reset-password`、`/account`、`/change-password`。API 为 `/api/account/*`，退出仅 POST。`/auth/callback` 不交换 URL 凭据，引导回数字码流程。旧 `/user/*` 不再使用，`/api/admin/v1/*` 明确拒绝。

账户页只提供本人账户状态及 S2 安全操作；不读取旧 CMS 简历资料，不包含 S3 多租户、编辑器或 AI 功能。

## 文档与版本

- [架构与复用边界](docs/ARCHITECTURE.md)
- [配置及安全边界](docs/CONFIGURATION.md)
- [本地测试与可信 HTTPS](docs/TESTING.md)
- [S2 结项、真实验收与历史 UNKNOWN](docs/S2-CLOSEOUT.md)
- [部署前清单](RELEASE-CHECKLIST.md)
- [GitHub 交付清单与本轮整理结果](docs/DELIVERY.md)

固定业务构建：`676c5c7c083f63be14c71be12dd79ccab67ec504bd7d89887bcb05ed8e29a1df`。历史真实 PASS 继续绑定当时各批工具和实际配置；本轮工具迁移的版本独立记录，不给新工具补写真实 PASS。

证书、私钥、真实账户资料、环境凭据及 `.runtime/` 原始记录不随仓库交付。HTTPS 工具只使用本包固定的 `.runtime/tls/` 材料，不导入历史探针；没有证书或系统未信任时安全拒绝启动，不自动安装或放宽信任。

本轮 S2 专用 Node 并存于 `$HOME/.nvm/s2-users/versions/node/v24.22.1/bin/node`，不改变 nvm 动态默认别名 `24` 的原解析。启动本包命令时仅在当前 shell 设置 `export PATH="$HOME/.nvm/s2-users/versions/node/v24.22.1/bin:$PATH"`，并先核对实际可执行文件与公开 pin。历史 24.13.0 及旧验收记录保留；不要用旧构建真实 PASS 代替新候选结果。

最新安全修复候选及后续双浏览器 HTTPS 证据见[交付状态](docs/FINAL-DELIVERY-CANDIDATE.md)；历史构建与真实验收结论保持各自版本绑定。

## S3.3 server foundation (disabled)

See [current S3 contract](docs/s3/README.md) for registered Proof trust, immutable isolated SQL history,
real acceptance scope and production deployment exclusions. S3 offline checks run as part of npm test.
No S3 route, live key, new DO binding or database migration is enabled by this code delivery.
