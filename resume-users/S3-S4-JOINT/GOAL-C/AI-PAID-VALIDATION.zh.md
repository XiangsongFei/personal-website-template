# AI Dev 四笔收费验证审批包

状态 **四笔验证已批准 / BLOCKED / NOT_RUN**。范围限独立 `Example-CV-AI-Dev` 项目、合成夹具、既有 J7 受控执行器和 US$0.30 应用硬上限。实际项目、受限服务账号和凭据在 OVH Dev 尚未核验。冻结实际组织和项目标识、运行人、时区、账单归属、可用限额和执行器摘要后才可派发。密钥只注入服务端保管，将权限限定为指定模型读取、输入计数和 Responses 生成。能力允许时配置项目与密钥级硬限。账单查看使用独立权限。额外套餐、充值和扩大调用范围不在此次批准内。 [项目、服务账号、密钥和费用设置](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)

## 模型与四笔额度

北京时间 2026-12-08 核对 `gpt-6.2-sol`、Standard、短上下文、低推理。每百万 Token 的美元价格为 uncached 输入 $2.00、缓存读取 $0.10、30 分钟缓存写入 $2.50、输出 $10.00。请求 `store:false`，禁用工具、外部文件和长上下文，不选 12 小时缓存写入、区域溢价或快速档。输出上限 1,500 Token，含推理 Token。 [模型与价格](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [Token 计数](https://developers.openai.com/api/docs/guides/token-counting)

| 顺序 | 合成夹具 | 输入计数预留 Token | 生成输入硬上限 | 生成输出硬上限 |
| --- | --- | ---: | ---: | ---: |
| 1 润色 | `refine-en-team` | 2,610 | 15,000 | 1,500 |
| 2 确认事实生成 | `generate-en-confirmed` | 3,152 | 15,000 | 1,500 |
| 3 中译英 | `translate-zh-en-long` | 3,023 | 15,000 | 1,500 |
| 4 英译中 | `translate-en-zh-terms` | 2,884 | 15,000 | 1,500 |

四笔生成按最贵的允许输入计价并加 10% 余量，预留 **US$0.23100000**。四笔输入计数保守按 $2.50/M 和相同余量另留 **US$0.03208975**，合计 **US$0.26308975**。建议在现有 J7 执行器中锁定本次应用总硬上限 **US$0.30**。尽量按实际计数和账单结算。允许一笔无模型生成的 GET 模型核验及四笔计数，最多四笔生成，串行、每笔 20 秒、自动重试零。计数返回超过任一夹具预留或生成输入上限时停发，复核后须重新批准。项目预算告警只通知，供应商硬限取决于该项目及密钥权限，而且计费生效可能延迟。即时放行以应用原键预留、并发保护和结算为准。 [OpenAI 使用与费用限额](https://help.openai.com/en/articles/6614457-troubleshooting-api-usage-and-spend-limits)

## 开始及退场条件

- 从固定版本离线运行 `node scripts/j7/provider-candidate.mjs`，冻结输入和指令摘要、计数体和生成体摘要、价格、计划 SHA 与批准窗口。离线候选 SHA 为 `8fc25b113c38428f74d08619297d4eaac3bb4782a6c2b99a09e0b44579a5ab94`。实际工件或供应商计费条件变更时重新核对。
- 先完成限额、白名单、每原键一次、并发保护、急停与受限出站预检。仅这四个合成夹具可以派发。生成须逐条对照已确认事实，遇到未经确认的成绩、组织、数值或失败时停止后续请求。
- 以每笔原键关联供应商请求、模型、实际用量、结算及应答摘要。如果返回超时或提交结果不确定，保留原键和预留为 `UNKNOWN`，暂停余下派发并独立对账。对账闭合或明确保留未知后停用临时执行身份、撤销密钥、归档批准及最小化票据。 [J7 执行预检](../GOAL-B/J7-PROVIDER-PREFLIGHT.zh.md)

## 账户核对及执行交接

公开模型目录和 Standard 价格已经核对，四笔预留预算继续为 US$0.26308975，审批硬上限继续为 US$0.30。`Example-CV-AI-Dev` 的实际项目 ID、组织访问层级、模型权限、密钥权限和项目/密钥硬限状态当前 **未能核验**。OVH Dev 未配置 OpenAI 项目管理连接或相应用途凭据。先在批准的实际项目中完成以下核对。 [模型目录](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [模型读取接口](https://developers.openai.com/api/reference/resources/models/methods/retrieve)

1. 由组织 Owner 在 API Platform 的 Projects 页面查找 `Example-CV-AI-Dev`。记录组织 ID、项目 ID、归属、区域与计费系数以及模型使用设置，确认 `gpt-6.2-sol` 在所选层级和地域可用。未批准区域溢价时使用获批的 Standard 短上下文费率。如果项目缺失，由 Owner 明确是否可在现有组织创建该专用项目。 [OpenAI Projects](https://platform.openai.com/settings/organization/projects)
2. 由项目 Owner 在项目 **Members → + Service account** 选取既有专用身份或创建一个。创建身份会同时生成密钥，先在 **API Keys** 编辑为 Restricted，再放入私有执行器的受管 Secret。仅为 `GET /v1/models/{model}`、`POST /v1/responses/input_tokens` 和 `POST /v1/responses` 开放所需能力。若界面把两项 POST 合并到 Responses 权限，记录平台实际粒度，并由服务端出站白名单固定路径、模型及请求摘要。禁止经 PR 或聊天传输密钥。
3. 在项目 Limits 确认当前生效的预算、告警及可选硬限。若支持 key 硬限，记录最小可配置额与确认生效时点，轮换 key 后重新绑定。应用执行器仍按原键预先占用预算，并验证四次生成上限、零自动重派和并发 1。平台的扣费传播延迟需在对账阶段覆盖。
4. 执行前用批准的专用 key 做一次同项目 GET 模型可用性校验，检查 `id` 以及供应商公布的停用信息。绑定实际 Project ID 的摘要、Worker 工件、限定 OpenAI API 的 HTTPS 传输和一次性运行窗口，核对硬上限与独立停发，才按本次批准派发。按原键关联供应商请求 ID、实际用量和项目账单，遇到费用、用量或权限异常立即停发。退场撤销 key，并保留原键、费用及 `UNKNOWN` 对账。实际模型查询、计数和生成各为 0，本轮费用为 US$0。 [OpenAI 项目、密钥及费用上限](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform) · [缓存计费](https://developers.openai.com/api/docs/guides/prompt-caching)
