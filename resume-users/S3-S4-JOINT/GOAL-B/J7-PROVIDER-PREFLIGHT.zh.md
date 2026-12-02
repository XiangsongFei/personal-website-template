# J7 Provider 预检材料

本机 `mock-wire` 在真实 Users Worker 的会话、工作区和 AI 配额准入之后，使用现有 Responses 序列化及输出验证器。请求经过 `USERS_AI_PROVIDER_REHEARSAL` 发送到仅由本地测试服务处理的 `https://users.ai-provider.example.invalid/v1/responses`。测试服务收到完整预期请求体，未收到浏览器 Cookie、用户 JWT、站点标识、原键或授权头。结果仍标为合成，随后通过同一准入账本结算。Worker 本轮没有真实 Provider 出口配置。

真实候选拟使用开发项目 `Example-CV-AI-Dev`、`gpt-6.2-sol`、Standard 和低推理。已核对短上下文标准费率每百万 token 输入 US$2、30 分钟缓存写入 US$2.50、输出 US$10。[OpenAI 模型费率](https://developers.openai.com/api/docs/models/gpt-6.2-sol)

四份固定夹具覆盖润色、经确认事实生成、中译英及英译中。运行时只允许一次模型只读查询、四次输入计数和最多四次生成，顺序执行并发为 1。单件输入上限 15,000 token，输出上限 1,500 token，关闭存储。保守预留 US$0.26308975，总上限 US$0.30。请求体、提示词、源文件和预算的摘要由 `node scripts/j7/provider-candidate.mjs` 生成，入口只生成清单。[Responses API](https://developers.openai.com/api/reference/typescript/resources/responses)

真实 Worker、开发项目当次可用性、凭据权限、项目预算、精确装配工件、Provider 出口以及授权文件仍须独立冻结。生成前必须由计数确认输入上限，并以实际用量复核成本。拒绝、超时或 UNKNOWN 维持原键，冻结相关调用，完成独立对账及撤销。禁止自动重试、使用真实简历或生产任何写入。实际 Provider 调用为 0。
