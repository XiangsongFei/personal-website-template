# J7 Provider 最终代码交付

本批将 J7 独立验收宿主、中继、HTTPS 传输和定向回归移植到批次 III 已合并的 main。Worker、AI 提示与显式采纳逻辑、冻结场景、SQL、锁文件和 J2-C2 恢复约束沿用 main。

## 本机入口

构建后，从 `example-cv-users` 运行以下离线验收命令。它使用合成身份及合成响应，包含本机 CONNECT、证书与主机名拒绝、共享截止、账本和 Worker 原键回读。

```sh
npm run build
node --test tests/j7-provider-*.test.mjs
```

实际付费宿主接口是 `openJ7ProviderHttpsHost`。独立启动器负责当前运行资格、出站路由、独占审批消费和无回显输入。它须显式传入已核准的本机代理端口，并以同一个端口调用 `inspectJ7HttpsHost`，把生成的宿主摘要写入新授权。主机固定为 IPv4 回环。每次请求均经该代理 CONNECT 到 `api.openai.com:443`，在目标 TLS 证书和主机名校验通过后才发送 HTTP。传输沿用场景剩余时间，有效期限不超过 20 秒，无重试或直连回退。正式审批范围为 `j7-local-paid-https-v3`。生产 Worker 无此接线。

## 验收证据适用范围

第三次独立验收的 Provider 源码为 `ab4c94bf32d7e8b120a48d4d504709b802e611f3`，宿主为 `948ec2887ad45a1e8fb08771807095a2a600212a`，366 件 Worker 全工件摘要为 `e9cfd58360a07d9cc8b9ebad6e57f4aeb628ca02bec463eb87a03adbcac52740`。四项合成场景经真实 Provider 通过，九次请求均为 HTTP 200，四笔应用原键均为 complete。历史两次 UNKNOWN 和三次审批消费在本机保留。按原合同计算的 US$0.010355 是使用量费用上界，平台实际扣款尚未独立核实。

交付宿主将本机端口从源码移到显式绑定，原有 CONNECT 目标、证书验证及不重试策略继续由同一发送路径执行。真实证据适用于原验收工件。交付 HEAD 通过合成回环及 Worker 回归验证，新工件以本轮构建清单为准。

与原冻结 Worker 源码相比，main 已含批次 III 的历史恢复界面、草稿协调和待核对文本回执调整，另有 J2-C2 的共享证据模块变更。本批保留这些差异，并以本轮 Users、J2-C2 和 S3 回归补证。端口摘要约束连接配置。独立启动器仍需确认监听归属及当前线路，并保留审批、凭据入口、历史回执与退出检查。
