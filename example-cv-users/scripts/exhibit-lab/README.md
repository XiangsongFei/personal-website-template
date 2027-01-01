# 晴港 · 无业务数据的私有绑定探针

这是独立的合成传输测试。它没有生产绑定、对象存储、域名、公开管理接口或正式控制权限。目标固定为 ecv-private-binding-lab。五个命名入口仅回显随机挑战、入口名、协议与运行版本。不能用来授权、唤醒或停展。即使远端探测通过，生产仍为 NOT RUN。

## Rev298 仅限 Mac 的单入口验证

保留已有实验服务，不部署 target 或 caller。不要再执行旧的全入口命令。此前 Commissioning 请求结果未知，禁止重发。旧运行记录留在原处。没有本地记录不证明未发过，先核对既有操作台账和同机操作人。若所有入口均已尝试或不能确认，停止在本地。

在 example-cv-users 目录，使用固定的 Node 24 及 Wrangler 4.154.0。控制台不得录入密钥。下面的本地测试不会建立 Cloudflare 会话。

~~~sh
node scripts/exhibit-lab/probe.mjs plan
node --test --test-concurrency=1 scripts/exhibit-lab/*.test.mjs
node scripts/exhibit-lab/probe.mjs --local Recovery
node scripts/exhibit-lab/probe.mjs status Commissioning
~~~

最后一条预期 UNKNOWN，退出 2。旧命令、不明确角色、重复入口、错误版本、超时也不返回成功。原有 probe.test.mjs 只检查合成目标。对照中让回环的 WebSocket 升级故意返回 503，目的是观察事件循环能否处理请求，不能解释为远程结果。

## 只验证一个此前从未尝试的入口

下列步骤只适用于 Mac 已有获准的隔离账号、现有授权环境和现有 ecv-private-binding-lab 版本。首先确认无公网地址、无生产资源、无存储、无额外计费、当前独占操作权及实验版本未更换。使用同一系统用户和原有本机账本。不要把审批范围扩大到其他 Worker。不要运行旧客户端或并行操作。

1. 变量 ENTRY 由 Mac 从 Recovery、Withdrawal、MediaWindow、MediaOwner 中明确选择一个从未尝试的角色。变量 LAB_VERSION_ID 必须是实际已核准的隔离版本 UUID。若无合适的角色，不执行命令。
2. 先核对 plan，检查本地工作目录和远端版本，保持现有账本与既有未知记录。只有独立核准测试后才单次执行第二条。收到未知结果或超时禁止重试。第三条只读本机回执。

~~~sh
node scripts/exhibit-lab/probe.mjs plan "$ENTRY"
ECV_BINDING_LAB=approved-isolated-only ECV_LAB_UNTRIED="$ENTRY" node scripts/exhibit-lab/probe.mjs --mac-remote-lab "$ENTRY" "$LAB_VERSION_ID"
node scripts/exhibit-lab/probe.mjs status "$ENTRY"
~~~

启动前在用户主目录 .local/state/example-cv/ecv-private-binding-lab 下排他创建该角色记录。reserved 落盘后才启动独立进程，代理就绪后先持久写 intent，再允许一次 RPC。按协议、入口、版本和挑战复核后落 receipt。所有文件仅本机使用。保留失败、未知及中断记录。换版本也不会清除占位。账本丢失或多机状态无法核实应停止，不能依靠本地工具证明跨机唯一性。

父进程不加载代理。启动上限 45 秒，调用 15 秒，回收 4 秒。超时终止本次子进程组，不宣布未到达。SETUP_ERROR 或 SETUP_TIMEOUT 表示客户端未下达调用，保留占位。CALL_TIMEOUT、CALL_ERROR、RECEIPT_MISMATCH 一律 UNKNOWN。已验证回执后若清理超时，保留已收到的证据但命令仍失败。只在 VERIFIED、清理成功且退出 0 时报告本入口成功。只回传脱敏 JSON、退出码和工具版本，不能回传原始代理、调试记录或凭据。

子进程用 [Wrangler API](https://developers.cloudflare.com/workers/wrangler/api/) 启动指定测试服务的代理，仅监听本机回环，工作线程通过一次性的本机 Worker 发起 [命名服务调用](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/)。没有提供业务管理路由。不能将这个探针改指正式展示服务。未实测跨区域 CDN 或生产绑定。

## 第三步 · 独立门禁接线

隔离绑定成功后再在合成数据上运行 #367 的 seed 和 recovery、#368 的 pictures 和上一批 operator/lab.mjs。探针只证明传输。真实控制必须继续按 E518 的首次初始化、锁定和独立停用步骤逐项核实。禁止把合成记录拷入生产。

1. 先保持原 Users 文字入口和原路由可用。独立服务先不接管流量，核实原三个跨服务读取绑定。确认 DisplayLog、DisplayWitness 及独立最低水位与业务备份隔离。旧写端变更冻结，核对原文、审批和撤销留档。通过私有入口完成首次 held，绝不根据空记录自动初始化。
2. 在唯一写入人受控的切换窗口，预先验证新读者双语、原网址、虚构声明、到期上限及独立停用回执。旧别名必须被隔离。保持文字读取连续需先确认原路由能整体、原子地转向已核准读者且旧路径不能旁路。无法满足时保持现状，不部署会先封闭原路径的 Users 版本。未获核准前不得唤醒。切换失败时不允许从旧授权复活。
3. 已有独立停用记录后，回退须保留同一读者和见证，先锁定再替换业务后端。不可回到绕开门禁的旧版本。公开地址不得改变。图窗保持关闭，只有新批准才给单个合成图独立授权。不得延长短租编辑资格或扩展十年文字许可。
4. 取独立双记录和两地的匿名回执后，离线运行 node scripts/exhibit-lab/cutover.mjs receipt.json。仅识别经过 Mac 核实的脱敏布尔对照，工具不会获取线上内容或自动切流。两地分别运行，任一 HOLD 均停止。

回执示例见 receipt.example.json。所有未知项保持 null。仅经核验的双语原稿相同、无缓存、停用接线、当前代次和见证才进入人工复核。不可把此回执作为访问许可。
