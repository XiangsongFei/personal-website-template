# 企业官网候选 · 受控接入

仅供已认证企业。默认不开通。应用应在企业所选工作空间挂载 app/dashboard/recruitment/company/index.tsx 的命名导出 CompanyEditor，传 org、scope、writable、page（企业目录所在页，从零起）。入口依据 organizations 行的 companySite、companyWritable、companyPublish。modules.companySite 只说明部署具备该模块。未改原个人页面。

## 独立隔离验收

Node 24.22.1、项目锁定依赖、仓库现有一次性 PG17.12 与本地浏览器。

~~~sh
npm run typecheck
node --test tests/company-editor.test.mjs
S5_PRODUCTION_BUILD=1 npm run build
node --test tests/company/worker.mjs
~~~

tests/company/sample.mjs 为虚构双语公司。Worker 集成用例需现有 Docker 夹具，创建虚构企业、签名会话、独立绑定和模拟访客目录。不可替换为生产备份或真实凭据。

## 绑定与回退

1. Users Worker 导出 CompanySite，新增独立 SQLite Durable Object 类与 ECV_COMPANY_STORE 绑定。保留现有迁移，追加唯一的新迁移标签和 new_sqlite_classes，仅经批准后由 Mac 执行。先不要启用功能。
2. 配置 ECV_COMPANY_MODE 为 editor-v1。ECV_COMPANY_SITES 为 JSON 数组，单项含 org（已批准企业 UUID）、slug（预留企业名）、epoch（独立正整数代次）、validUntil（毫秒时间戳），以及可选 editors（专用账号 UUID 列表）。不支持自行领取网址。仅名单内已认证、未到期企业。每次访问重新通过会话及签名 RPC 验证成员。owner、admin 可发布，viewer 仅在独立编辑名单内可保存且不能批准图片和发布。HR、其余 viewer 只读。需由企业工作空间确认编辑者无招聘资料权限。
3. 编辑命令经 /api/recruitment，专用头 X-Company-Site 为 v1。上传由浏览器将图片重新编码为独立 PNG，不关联个人素材。每个企业 48 件，每件 512 KiB。确认上传、保存关联、逐项授权、提交审核及明确发布为不同动作。撤回发布保留地址、草稿和历史。恢复生成新草稿，不自动重发。当前审核是提交版本加发布人明确确认，不强制两位不同人员。
4. 访客开关 ECV_COMPANY_PUBLIC 为 visitor-v1，ECV_COMPANY_ORIGIN 为 https://example-cv.com 或测试专用的 https://website.example.invalid。Mac 另行评估 /company/* 的 Worker 绑定，不更改根路径和个人站点。ECV_COMPANY_REGISTRY 为仅内部可达的服务绑定，POST https://company.invalid/status 仅接收 org、slug、epoch。必须返回相同三值、active 与 confirmed 均为 true、validUntil 未过期及 publicationId 等于本次发布回执 UUID。目录必须独立于可恢复的官网数据库，使用权威地址、企业有效性和运营审批确认。未提供绑定时不启用发布。不得部署测试目录。
5. 访客入口 /company/{slug}?lang=zh 或 en，另有 /company/{slug}/careers。目录可返回 jobs 数组，只展示 org 一致、approved、public、active 均为 true、validUntil 未过期、title 对应中英文与 HTTPS url 均有效的岗位。无权威数据则不展示岗位。
6. 先停访客开关或关闭独立目录，再停编辑。保留数据库和绑定。恢复旧副本前递增独立 epoch，旧指针、图片授权和旧链接关闭。逐项重新核验与发布。不要回退到旧代次。私有稿、审核和版本历史需要独立保管与留存政策。生产回退、绑定和访问验证由 Mac 执行。

文案助手仅作七类模拟原文整理，按企业独立记录，翻译项只使用已提供的对应语言稿。没有真实调用、自动发布或计费。
