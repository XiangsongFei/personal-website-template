# P01 单次执行申请（尚未准入）

只申请一个新建的 OVH Rootless 隔离网和新空卷，限 4 小时，4 vCPU、6 GiB、10 GiB 上限，新增费用零。名称、镜像本地 ID、端口、依赖顺序及禁用项见 [local-window.json](local-window.json)。使用 Node 24.22.1，浏览器经受信本地 TLS 访问回环入口，禁用外部出站。执行人和只读观察人分开，后者不得共用应用连接。没有创建、安装或网络调用的默认入口。

1. 先放行本地身份绑定和隔离观测权限。项目 Ref、issuer 为 null 时绝对禁止装载。当前 ops/phase1 的三项服务引用固定 TARGET，登记器和 PostgREST 检查 Hosted 主机、签发者、版本与 TLS。需要独立审核的本地目标适配，绑定真实本地服务身份、ES256 JWKS、证书、DB 与 Auth 实例。不能拿历史渲染目录、伪造 Ref、DNS 别名或合成 Worker 顶替。核实入口只在回环、目标为空、无外部邮件、无共享凭据、四镜像一致、磁盘和内存充足。任一不符即停。
2. 按 scripts/s36-hosted/render-goal-c-phase1.mjs 的目标校验、输入摘要及清单顺序核签本地专用输出，匹配 170011 和实际平台 ACL，逐份故障即停。原始 01–08、10–12、33 仅作封存输入，Stage 39 走 overlay-03，另有六个文本 RPC 和三份读写接线。先只装闭态 20 项，独立读取 phase1-closed-readback，拒绝任何开放业务、登录残留、发布及出站。未包含平台 ACL 差异的目标须单独核定。禁止 Stage 40、公开路由、活动续期和恢复。
3. 申请分别记录本地 Stage 33 激活和 P 文本开放两项决定。前者开启真实凭据水位，涉及全局事务锁及全体用户。后者依赖已生效的触发器和 fence。未批准任一项时停在闭态。用本地 GoTrue 和 Mailpit 创建并确认 A、B、C 三个全新合成账户，仅列 A、B 两槽。凭据、Proof 代次及登录有效期均落在窗口内。按 phase1-open 要求使用三个专用登录角色，连接上限各 2，API 到 request 仅 SET。独立登记 socket、验签服务、PostgREST 与三个 mTLS 接收器先验身份再接 Worker，状态入口仅 status。逐项验证停签、停写和精确断连能力后才接浏览器。
4. 由获准驱动在独立空白 Chromium 上下文（阻止 service worker、中文 UI、无路由替换）分别调用 browser.mjs 的 exerciseAccount({page,signIn,markers,note,record,keepKey})。signIn 走密码 UI 等待登录成功，markers 以 introduction 及九个 textSections 为键，每键含不同 zh/en 纯文本，共 40 个唯一短标记。note 是未提交的另一个标记。keepKey 在观测到请求时由获准驱动在私有内存单独保留原键及站点关联，供独立对账，不写入日志。record(step,value) 逐笔只追加脱敏结果。C 用 observeControl({page,signIn,record}) 在独立空白上下文走同一密码入口但未经准入，只观察拒绝，核对 Worker 业务读写为零和数据库无资格及工作区。缺口不以零代填。
5. 在登录、十次提交、刷新、重登、等待 301 秒跨过业务到期点、拒绝后和再登录分别由观察人用 reviewer 连接调用 observer.mjs 的 observePrivate(observer,owner)。要求独立验证实际数据库、只读权限、快照可见范围及三个合成 UID，缺权限或 RLS 不完整视为未知。只保留哈希和时间，不保存原文、JWT 或 Cookie。将 sites[0].stored 与 save-* 的 row、重读的 values 及 savedPreview 分区对齐，检查同一 site、唯一 workspace、无域名和设置、unpublished、无快照和发布修订。预览核实十区响应和两区双语可见文本。
6. 另由获准的 Auth 与服务观察人核对当前登录、session_label、issue 消费、未续期的 expires_at、拒绝时刻、仍有效的 Auth 和未改变的数据库修订。不能凭等待或 403 判到期。与 #193 的 comparePrivatePilot 对接时，登录方式、实际资格、无恢复、丢回执对账、改密和非试点恢复、独立备份恢复均须另取原始证据。缺项不得调用全项比较或宣告通过。容量另审。
7. 来源偏差、激活或发布、串户、未知回执、超时、观测丢失立即停新请求。禁止重发未知写，保留原键按 phase1-reconcile 对账。关闭入口并执行已核准的 phase1-stop，核对登录禁用、scope 清空、连接归零和阶段闭态。导出并异机复核脱敏证据、停用专用密钥，再按目标清单核准 overlay-04 适用性和清理本次独占资源。失败保全现场，不重置历史环境。

离线仅运行 `node --test tests/phase1-pilot/offline.test.mjs`。该测试使用内存样本，不能证明浏览器、数据库或 Hosted 行为。
