# Rev296 · 只读历史对账与新批接续

本地运行 node scripts/host/provider-accounting.mjs 即可查看已知汇总。缺少明细返回 HOLD、退出码 2。全程不连接网络、不访问数据库、不调用模型、不发起预检，也不签发审批。新工具仅导入原 trial3-close.mjs 的只读 plan，原 3 美元检查与旧账保留。不要将旧应用、旧计划、撤销脚本或补偿脚本当成新授权的安装程序。

## 历史批次

所有金额使用整数纳美元。第三批历史上限 3000000000，本次确认上限 3550000000。累计 32 次含预检和重试，保守占用 3544528000，差额 5472000。差额不自动产生请求资格。未知、失败、未采用、重复候选与迟到回执均不释放原预留。未提供最终逐请求记录时，实扣未知。该差额与历史额度不可转入新批。

仅在 Mac 已批准的账本环境中执行。不要向其他端提交原始账本、账单、真实请求、密钥或签章材料。使用原 TRIAL3.md 与 ACCOUNTING.md 的 sealed 第三批快照，补充 preflights 数组，将每个预检 attempt 恰好列一次。api 中一个实际调度尝试一行，重试复用业务请求时仍须有不同 attempt。workspace 为第二本镜像，不再叠加到调用次数。拒绝重复尝试、来源冲突、未匹配或无法确认的镜像、被截断或超预算的记录。可能重复只提示，不扣减两边的保守占用。最终费用只能放在单独的 receipts 数组，不能覆盖原始行；未知状态的迟到映射须有独立的调度凭证。估值和聚合账单不能替代最终收据。将输入限制为所需字段及本地不透明标识。

~~~sh
node scripts/host/provider-accounting.mjs "$BOOKS"
~~~

未签章时返回 HOLD。明细匹配后给出 accountedDigest。对输入的尝试、镜像、最终收据分别按 attempt 排序，预检标识排序，对象按键排序，连同不可变历史汇总、分账金额和格式版本生成 SHA-256 摘要。增加迟到证据或改变快照后，原签章不能复用。若新批已入账，后续旧批回执只供原批存档，严禁重新建立或重置新批。

## Mac 单独签章和单批约束

只有 Mac 能核实实际历史记录及用户授权。外部审批工具使用独立保管的 Ed25519 密钥对 signingBytes(statement) 返回的 UTF-8 字节签名。不得向本工具传私钥。审批文件只有 statement 与 signature 两个键，signature 为标准 Base64。验签公钥使用可信来源的 SPKI PEM，不能取自未经核对的申请或样例。脚本无法自行证明验签人身份、冻结其他执行端或读取正式账户。

statement 恰好包含以下字段。

- purpose 固定 ecv.mac.third-review.fourth-batch.v1，batchId 为唯一小写 UUID v4，accountedDigest 绑定本次明细。
- approvedNanoUSD 固定 5000000000，requestLimit 固定 100。
- allAttemptsChecked、booksChecked、duplicatesChecked、unknownsRetained、noOutstandingMismatch、dispatchPaused、singleBatchConfirmed、approved、enabled 必须逐项明确为 true。没有可接受的正式签章时保持关闭，不得根据示例自行批准。

~~~sh
node scripts/host/provider-accounting.mjs "$BOOKS" "$AUTHORIZATION" "$TRUSTED_PUBLIC_KEY" "$REGISTRY_SNAPSHOT"
~~~

第四个位置为已核对的独立批次登记快照，schema 固定 ecv-fourth-slot-v1，prior 为此前同一槽位的完整 providerBatch，确认从未发放才可为 null。没有登记快照不得继续。已有相同配置只返回 REPLAY_NO_CHANGE，不再输出新配置。已有不同批次则 HOLD。只有空槽且全部检查通过才输出 READY_FOR_MAC_REVIEW 与 providerBatch 包含的 batchId、approvedNanoUSD、requestLimit、accountedDigest、approved、enabled。工具无法执行单槽占用，正式服务必须在事务内固定原始记录，拒绝重复发放、换号重置和并发冲突。不得依据离线快照并发入账。

所有输出都保留 mayDispatch=false。退出码 0 可能表示可供 Mac 终审，也可能只是相同批次重读，绝非可调用许可。服务端必须另核身份、独立审批、任务范围、版本、费用和剩余次数，禁止将模拟审核或原 funding 与本新批混用。停用时保留旧批和新批账本，再启用也不得改变额度、计数或恢复已用额度。
