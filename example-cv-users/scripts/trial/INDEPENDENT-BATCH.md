# 虚构招聘试点 · 独立新批

Rev298。默认关闭，仅限已核实的单个虚构企业和指定身份。本实现没有启用模型，没有生产参数或调用权限。

1. 封存 third 既有 32 笔，保守占用 3.544528 美元，旧审批上限 3.55 美元，差额 0.005472 美元不转入新批，也不用于新增调用。历史对账并行推进，实扣待核。不能释放未知预留。
2. 仅替换受控端的既有试点计划。原 trialOrg、独立 owner、reviewer 和可选 hr、到期时间及签名身份校验仍必需。mode 设为 provider，移除模拟审批和旧 funding；原有模拟或旧正式审批不能继承。providerBatch 新合同严格包含 policy 为 independent-pilot-v2、batchId、approvedNanoUSD、requestLimit、approvalDigest、approved=true、enabled=true。providerReview 必须明确 exclusive、verifiedPrices、syntheticOnly、verifiedSubjects 全部为 true。默认只允许现成虚构岗位或资料。可选 sourceDigests 是 Mac 已核验的合成补充原文 UTF-8 字节摘要（SHA-256 小写十六进制，最多 32 条，以实际提交的 trim 后正文为准）。浏览器不能指定额度或模型。
3. 仅 Mac 在取得独立批准后核实有效正整数的次数上限、金额上限（纳美元）、请求预留及费率。requests 和 cap 不得超过对应已批准值，金额与次数的乘积不得溢出安全整数。没有默认新增额度。核准依据须涵盖企业、人员、批号、期限、费用、次数和供应商范围。approvalDigest 为该依据的 SHA-256 小写十六进制摘要，另配 ECV_TRIAL_ALLOCATION_DIGEST 同值，ECV_TRIAL_PROVIDER 为批号。服务端绑定 ECV_TRIAL_ENTERPRISE_KEY。rate 的 model、priceId、inputRate、outputRate、maxInput、maxOutput 由 Mac 据实际资格和价格填写。Sol 与 Astra 均需现场核实。原无 policy 的已对账合同仍只接受原固定数额、次数和 ECV_TRIAL_ACCOUNTED_DIGEST，独立合同禁止混入旧凭据。变更已固定批次不能重开计数。
4. 使用原专用身份送审和独立正式审核者确认，未确认不能调用。首次提交时即固定唯一增批席位、名录、总限额和签发摘要。模型、价格和补充白名单变化重新送审，仍扣同一批。不得重置对象、另建命名空间或改批号绕开历史记录。对账工具和签名核验由授权端负责，Worker 只校验已配置的受信元数据与持久状态的一致性。
5. 先落盘预留，再执行一次调用。调用次数和保守预留分别计，估值由实际回执 token 和已审核费率计算，不代表实扣。失败、迟到、结果未知、响应重定向和已停用后的在途回答均不自动退回预留；同一请求不再次派发。新批状态汇总仅给正式审核者。超预留观察拒绝继续执行。停止时通过已有 stop 流程并关闭服务端开关，保留绑定与账本。回退前务必停用真实派发，禁止恢复旧批的执行资格。

## 离线验证

在 example-cv-users 中使用 Node 24.22.1 运行 node --test tests/provider-batch.test.mjs。仅用内存 SQLite、模拟费率、模拟响应和虚构资料。勿将测试对象写入真实配置。

## Rev300 · 新建独立岗位私稿

只在独立新批的正式批准范围明确允许负责人输入虚构文本时，才在 providerReview 增加 interactive，值为 owner-fictional-v1。默认缺省沿用原文摘要清单。此变化纳入 planStamp，需要正式审核者重新批准。模拟审核资格无效。旧批资金与固定计数不变。

负责人进入企业工作台的岗位助手，新建独立岗位私稿。仅限前三个岗位任务。提交前明确确认原文只包含虚构要求。服务端验证独立审批、会话、负责人、草稿、无旧岗位和资料引用，拒绝常见联系信息。规则无法单独证明任意文字均为虚构，正式试用仍限可信操作员。HR、旧岗位补充与指定字段替换继续核对摘要。面试、摘要、邀请仍只接受已有虚构授权资料。不得发信或发布。

Mac 可在独立批准后用「岗位名称：景观记录助理。必须掌握 Excel，GIS 优先，不要求英语证书。」验证首次生成。确认来源中没有旧岗位的 SQL、React 或薪酬，编辑后手动保存、刷新、人工采用、撤销。核对同一请求的预留、用量和状态。超时或无可用输出时先核对原请求，禁止自动重试。停止时关闭新批 enabled 或撤销正式批准，保留原对象与全部历史账本。去掉 interactive 后重新审核可退回仅摘要模式。
