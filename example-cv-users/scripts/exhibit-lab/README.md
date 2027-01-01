# 晴港 · 无业务数据的私有绑定探针

这是独立的合成传输测试。它没有生产绑定、对象存储、域名、公开管理接口或正式控制权限。目标固定为 ecv-private-binding-lab。五个命名入口仅回显随机挑战、入口名、协议与运行版本。不能用来授权、唤醒或停展。即使远端探测通过，生产仍为 NOT RUN。

## 第一步 · 离线

在 example-cv-users 目录使用项目锁定的 Wrangler，开发复测使用 4.154.0。

~~~sh
node scripts/exhibit-lab/probe.mjs plan
node --test scripts/exhibit-lab/probe.test.mjs
node_modules/.bin/wrangler deploy --dry-run --config scripts/exhibit-lab/wrangler.jsonc
~~~

plan 不获取代理或登录。测试使用本地 workerd。错误版本、错误入口和缺失的切换前置都必须被拒绝。

## 第二步 · 仅 Mac 可执行的远程测试

必须先核对已获准的非生产账号、现有免费额度、角色权限和隔离宿主。不得复用生产名、生产绑定或付费资源。若目标不存在且无创建授权，保持 BLOCKED。只向确认归属的专用测试服务安装 target.mjs，核查无路由、无 workers.dev、无其他绑定。记下测试版本 ID，只留 Mac。首次执行前确认本地配置与 PR 完全一致。

~~~sh
node_modules/.bin/wrangler deploy --config scripts/exhibit-lab/wrangler.jsonc
ECV_BINDING_LAB=approved-isolated-only node scripts/exhibit-lab/probe.mjs --mac-remote-lab "$LAB_VERSION_ID"
~~~

第二条命令只用私有绑定，使用正式服务计划采用的 [Wrangler getPlatformProxy](https://developers.cloudflare.com/workers/wrangler/api/) 和 [指定 RPC 入口](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/)。禁止从云端运行。版本摘要仅供对照。只回传程序输出中含 remote 字段的单个 JSON 对象及退出码，不回传调试日志。remote_proxy 失败时核对本机项目版本、账号、权限和路由环境。named_rpc 失败时逐项比对命名导出和实验版本。VERSION_OR_ROLE 表示回读证据不一致。失败后不重试写入或转用公网。本程序不会自行部署、删除或停用任何 Worker。

## 第三步 · 独立门禁接线

隔离绑定成功后再在合成数据上运行 #367 的 seed 和 recovery、#368 的 pictures 和上一批 operator/lab.mjs。探针只证明传输。真实控制必须继续按 E518 的首次初始化、锁定和独立停用步骤逐项核实。禁止把合成记录拷入生产。

1. 先保持原 Users 文字入口和原路由可用。独立服务先不接管流量，核实原三个跨服务读取绑定。确认 DisplayLog、DisplayWitness 及独立最低水位与业务备份隔离。旧写端变更冻结，核对原文、审批和撤销留档。通过私有入口完成首次 held，绝不根据空记录自动初始化。
2. 在唯一写入人受控的切换窗口，预先验证新读者双语、原网址、虚构声明、到期上限及独立停用回执。旧别名必须被隔离。保持文字读取连续需先确认原路由能整体、原子地转向已核准读者且旧路径不能旁路。无法满足时保持现状，不部署会先封闭原路径的 Users 版本。未获核准前不得唤醒。切换失败时不允许从旧授权复活。
3. 已有独立停用记录后，回退须保留同一读者和见证，先锁定再替换业务后端。不可回到绕开门禁的旧版本。公开地址不得改变。图窗保持关闭，只有新批准才给单个合成图独立授权。不得延长短租编辑资格或扩展十年文字许可。
4. 取独立双记录和两地的匿名回执后，离线运行 node scripts/exhibit-lab/cutover.mjs receipt.json。仅识别经过 Mac 核实的脱敏布尔对照，工具不会获取线上内容或自动切流。两地分别运行，任一 HOLD 均停止。

回执示例见 receipt.example.json。所有未知项保持 null。仅经核验的双语原稿相同、无缓存、停用接线、当前代次和见证才进入人工复核。不可把此回执作为访问许可。
