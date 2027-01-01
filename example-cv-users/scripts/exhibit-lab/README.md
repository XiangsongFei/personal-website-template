# #381 · 仅本机回环的分段诊断

**Commissioning 和 Recovery 都保持 UNKNOWN。禁止重发、换入口、重新部署或补写旧账。** 本版移除远程会话创建，旧远程命令及底层执行入口都拒绝。不要从旧分支执行远程命令。无需真实账号、版本 ID、远程环境变量或任何凭据。

## Mac 最短复验

在本 PR 的 example-cv-users 目录，使用项目已有 Node 24、Wrangler 4.154.0、Miniflare 和 TypeScript。只运行一次以下命令，通常约一分钟。

~~~sh
node scripts/exhibit-lab/probe.mjs verify
~~~

退出 0 且 matched 为 true 表示九个本机对照均符合各自预期，包含预期超时和断开。remote 和 production 始终为 NOT_RUN。只保留本次 JSON 及退出码。若退出 2，按首个 matched 为 false 的场景定位。不要用其他真实入口验证。仅需短组时用 diagnose 替代 verify，仅需长连接组时用 timing 替代 verify。三个模式不接收任何额外参数。

### 证据解释

运行时从本地锁定的 Wrangler 安装包读取代理和服务端 Worker 模块，版本或封装不符即关闭。前端只发往 127.0.0.1 的随机端口，使用本机一次性调用端、内存代理、两个单连接观测点和断网合成 Echo。没有远程靶标、持久业务库或公网管理地址。所有入口历史都不参与合成调用。没有连接重试。看门狗独立于模拟服务进程。

- events.ms 为父进程单调时钟的相对观测毫秒。durations.call 从 DISPATCH 开始，不包含初始化。null 表示没有对应事件，不能当作 0 毫秒。跨进程传递与调度会计入这些差值。
- LOOPBACK_RECEIVED 表示一次性调用端收到请求。PROXY_REQUEST 与 UPSTREAM_REQUEST 表示两段各自观察到请求。UPSTREAM_UPGRADED 与 PROXY_UPGRADED 分别要求实际的 101 响应边界。握手完成不等于 RPC 完成。
- PROXY_REQUEST_BYTES 与 UPSTREAM_REQUEST_BYTES 是升级后的首批数据。TARGET_RECEIVED 和 TARGET_RETURN 来自合成端。UPSTREAM_REPLY_BYTES 与 PROXY_REPLY_BYTES 为两个方向回程首批数据。只有 REPLY_MATCHED 和 VERIFIED 都出现才证明合成应答与该次请求一致。
- CLEANING 和各组件 DISPOSED 反映资源释放，EXIT 单列。清理超时不会抹掉已匹配的合成回执。进程间只传固定场景名和固定阶段名，不记录头、帧内容、正文、连接串、密钥或异常原文。

|场景|预期|
|---|---|
|echo|匹配回执并关闭|
|paused|回环已收到，代理未转发升级|
|beforeUpgrade|向上游升级前切断，未收到 101|
|afterUpgrade|升级后扣住请求，未观测到合成端接收|
|afterReply|已收到上游回程数据，转交前断开|
|lostReply|已收到上游回程数据，回程被扣住直至调用超时|
|slowCleanup|已匹配，故意阻塞清理，4 秒后看门狗停止，清理 UNCONFIRMED|
|deadline15|合成端独立等待 16 秒，15 秒时触发原调用期限|
|forward16|独立本地对照仍等待 16 秒，观察窗口为 21 秒，验证长连接回程|

两个时间对照使用各自新建的断网合成服务。没有修改正式时限。不能据此推断远端最大时限或两笔历史请求是否到达。没有分段数据的旧 CALL_TIMEOUT 只能证明客户端在期限内未收到匹配结果。

## 开发复核

~~~sh
node --test --test-concurrency=1 scripts/exhibit-lab/*.test.mjs
~~~

保留了原有隔离验证和只读切换核对。老版本 Node 同进程直调的阻塞对照有意终止子进程。它和这次 Mac 观察到的超时有不同的证据边界。不得据此切换站点、修改真实控制记录或将模拟成功记作真实通过。

### #381 增量检查

只在本机执行 `node --test scripts/exhibit-lab/link.test.mjs`。测试把同一份合成握手与首帧分开、合并及跨终止符传送，另有受控写入失败。UPGRADED 表示本机观测点已完成响应头的下游写入，不能证明对端已处理。帧故障只作用于头部结束之后的数据。两个历史远程结果仍为 UNKNOWN，不运行任何远程测试。
