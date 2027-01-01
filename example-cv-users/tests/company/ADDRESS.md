# Business · 受控企业短名

仅用于已审核的虚构企业和专用测试短名。所有绑定默认关闭。此提交接续企业官网 PR，使用与网址生命周期 PR 相同的 address-lifecycle.ts，合并后核对该文件摘要。个人网址和企业 /company/{slug} 属于独立命名空间。

由 Mac 先核对实际 Worker、域名路径权益、SQLite 配额和完整迁移历史。保留现有绑定，另加独立 CompanyAddress 类及持久 ECV_COMPANY_ADDRESSES。只把 /company/* 指向已核准的应用，不接管旧个人地址和 CMS。沿用 COMPANY.md 的编辑开关。公开目标优先 https://sites.example-cv.com，名单和审核材料必须使用同一站点。先停用并验证无访问，最后在受控范围内选用以下一种方式。

1. 现有实时 ECV_COMPANY_REGISTRY。保留其外部逐次状态核验。该路径不提供内部短名释放。
2. 不设置外部服务。设置 ECV_COMPANY_ADDRESS_MODE=controlled-v1 与 ECV_COMPANY_APPROVALS。后者为操作方独立核实的 JSON 数组。每项包含唯一 org、slug、epoch、confirmed=true、active=true、issuedAt、validUntil。时间均为 Unix 毫秒，期限最长 24 小时。jobs 只能含已确认、可公开、目前仍生效的岗位。未获独立同步凭据时留空。凭据过期、状态不符、未绑定或多个目标冲突均关闭访客访问。不读取人才或私人岗位表作为公开来源。

控制模式的记录并不自动感知数据库中的实时认证或岗位变更。停止或删除岗位须先同步关停审批条目，核实访客读回。不能保证实时同步时不可对外开放招聘岗位。真实企业上线前走实时权威来源。

所有者和管理员需主动确认发布。逐图撤权、替换、历史恢复会推进最低可用版本。内容编辑仅保存，不查看人才。只有所有者可经二次确认释放网址。释放立即停止读图和访问，保留草稿和版本。30 天内可取消，需重新授权和发布。到期不自动回收认证企业地址。不得批量回收。需要人工处理权益和独立恢复水位，确认 CDN 与旧链接后再处理。新组织不能复用旧服务实例或授权数据。

回退先移除公开入口并停止新发布，保留两个独立存储及其迁移史。切勿用旧备份覆盖地址和权限前沿。跨对象操作不承诺分布式事务，指针或最低版本不符时拒绝公开。处理中断要先重新读取状态，切勿代替用户发布。读取、变更和重新发布需重新核对审批。

隔离复现使用 Users 本地依赖。
~~~sh
S5_PRODUCTION_BUILD=1 npm run build
node --test tests/company-address.test.mjs tests/company-editor.test.mjs
node --test --test-concurrency=1 tests/company/address-worker.mjs tests/company/worker.mjs tests/company/browser.mjs
~~~
