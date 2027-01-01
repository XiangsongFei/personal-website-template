# 虚构招聘试点 · 独立新批

默认不开放。仅 Mac 审核、对账及获批后的受控服务端可配置。本分支没有启用真实模型，没有任何原始账本、签名、凭据或测试账户资料。

1. 封存 third 既有 32 笔，保守占用 3.544528 美元，旧审批上限 3.55 美元，差额 0.005472 美元不转入新批，也不用于新增调用。先用账本线离线工具核验原始账本及审批，只交接已确认的 providerBatch。未完成不得配置真实模式。
2. 仅替换受控端的既有试点计划。原 trialOrg、独立 owner、reviewer 和可选 hr、到期时间及签名身份校验仍必需。mode 设为 provider，移除模拟审批和旧 funding；原有模拟或旧正式审批不能继承。providerBatch 严格包含 batchId、approvedNanoUSD=5000000000、requestLimit=100、accountedDigest、approved=true、enabled=true。providerReview 必须明确 exclusive、verifiedPrices、syntheticOnly、verifiedSubjects 全部为 true。默认只允许现成虚构岗位或资料。可选 sourceDigests 是 Mac 已核验的合成补充原文 UTF-8 字节摘要（SHA-256 小写十六进制，最多 32 条，以实际提交的 trim 后正文为准）。浏览器不能指定额度或模型。
3. requests 不超过 100，cap 不超过 5000000000，hold、cap 和单价均用整数纳美元。rate 的 model、priceId、inputRate、outputRate、maxInput、maxOutput 由 Mac 据真实资格和有效价格填写。gpt-6.2-sol 为日常基线，gpt-6.3-astra 仅限经重新审核的复杂任务对照。测试费率不可作为真实依据。设置独立服务端 ECV_TRIAL_ACCOUNTED_DIGEST 与已签发摘要相同，既有 ECV_TRIAL_PROVIDER 指向批次 ID，凭据仅保留在受控端。不得同时绑定旧传输服务。
4. 使用原专用身份送审和独立正式审核者确认，未确认不能调用。首次提交时即固定唯一增批席位、名录、总限额和签发摘要。模型、价格和补充白名单变化重新送审，仍扣同一批。不得重置对象、另建命名空间或改批号绕开历史记录。对账工具和签名核验由授权端负责，Worker 只校验已配置的受信元数据与持久状态的一致性。
5. 先落盘预留，再执行一次调用。调用次数和保守预留分别计，估值由实际回执 token 和已审核费率计算，不代表实扣。失败、迟到、结果未知、响应重定向和已停用后的在途回答均不自动退回预留；同一请求不再次派发。新批状态汇总仅给正式审核者。超预留观察拒绝继续执行。停止时通过已有 stop 流程并关闭服务端开关，保留绑定与账本。回退前务必停用真实派发，禁止恢复旧批的执行资格。

## 离线验证

在 example-cv-users 中使用 Node 24.22.1 运行 node --test tests/provider-batch.test.mjs。仅用内存 SQLite、模拟费率、模拟响应和虚构资料。勿将测试对象写入真实配置。
