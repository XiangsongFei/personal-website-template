# 晴港 v9 独立读取门禁

此交付不会绑定域名，不开 workers.dev，不访问生产。只服务单一已确认的 /company/virtual/fictional-studio，沿用原路径、原发布 ID 与截止上限。Contacts、招聘与原始个人文件没有此入口。状态不确定一律 404 空体，不缓存。不要把部署、重启或页面过期当作永久撤回。

## Mac 接线顺序

1. 先核当前站址、已发布文本和原有撤权历史。缺完整证据时停止，不得用待恢复的业务副本证明其自身仍可展示。保留原五个 Users 类及绑定。检查 Workers 现有额度与路由权限。exhibit/wrangler.jsonc 是无公开路由候选。三个跨脚本 binding 只指向 Users，核实实际脚本名。不要把客户端、个人档案、生产数据或密钥写入配置。
2. 将独立 Worker 作为**唯一**访客入口，保留独立部署生命周期。DisplayLog 与 DisplayWitness 是该站点两个单独、固定名称的 SQLite 类。不能放入 Users 备份、复制、清空或随业务回退。顺序号及完整头必须一致。部分写入或分叉时拒绝读取，需独立核对证据，不得选择较旧副本覆盖。DISPLAY_MINIMUM 必填，初始为 1，后续只能提高到受控留档的可信最低序号。丢失任一对象时不得用初始化命令补齐。
3. 三个服务入口均只供私有 Service Binding。一次性独立操作方绑定 Commissioning；受控恢复作业绑定 Recovery；Users 仅加 services 项 {"binding":"ECV_EXHIBIT_STOP","service":"ecv-fictional-display","entrypoint":"Withdrawal"}。禁止把前二者给业务 Worker。HTTP 不提供管理员操作。授权接口以绑定为准，不能让浏览器提交控制参数。首次启用后移除 Commissioning 的调用方绑定。不要将这些 RPC 转发成公网 API。
4. 仅首次授权时，由核准的受控 Worker 调用 Commissioning.inspect(site)。site 精确字段为 origin、owner、approval、receipt、publicationId、epoch、version=9、expiresAt，沿用已确认的值，毫秒截止不晚于北京时间 2037-01-02 10:55:48。逐项与独立留档核对 scope 与 text 后才可调用 initialize(site,{scope,text,confirmed:true})。双空记录也不会自动激活，仅产生 held。不得把 inspect 自身视作授权。保存回执并分别核查两种语言。实际凭证和身份标识不进入云端交接。
5. 对照 exhibit/restore.mjs 和 control.mjs 绑定操作端。用 preview 读回 held，人工批准与当前 tip 完全匹配的 scope、text、confirmed 和 tip。resume 在服务器再次读实际业务快照，比较新鲜的头与正文，只有精确匹配才可恢复。不能用旧票据、历史开关或本机浏览器状态替代。
6. 仅在单站切换窗口执行。原公开访问先锁定或隔离，冻结旧写入端，核实独立宿主对两个旧入口和新路径都具唯一控制权。按原获准主机配置精确路径和子路径，不接管个人站或 CMS。保留原站址。关闭任何绕开门禁的旧绑定、直接应用地址、旧缓存与别名。Users 在两个既有正式域拒绝直接返回这个页面。启用独立 Worker、核对停展入口和原三项读取后再恢复写端和展示。只发布 Users 而没有独立路由会令该页面关闭。试验预约未授予普通企业或人员认证资格。

## 恢复、回退与停止

恢复前把备份流程放在 restoreOrRollback(control, observed, replaceAndCheck) 的回调内。control 是 Recovery 的私有 RPC，observed 来自 preview。脚本先原子校验各自序号并写入相同的 held，读回一致才调用回调。回调返回已核的 {checked:true,scope,tip}。任何中断后仍 held。回来后仍需核验，并用新票据调用 resume。恢复业务数据不会写入日志。未进入 hold 时每个请求仍前后重核两个独立存储，业务证据缺失后自动锁定，不能靠回放自行恢复。

永久停止用 stop(control,observed)，stopped 为终态，无 resume、覆盖、清理、重置或改用其他对象名。真实业务撤回须先写独立停用记录，再变更公司发布或模拟审核。短期审核过期后由独立停止端执行，不重新授予审核。回执丢失先重读，不发新授权。错误或失联时不得声称已成功撤回。已解码或已下载的内容不能追回。

回退目标为兼容原三项只读接口的业务构建，独立门禁必须保留。旧应用没有可靠停用接线时保持 held 并冻结其写端。禁止切回直接对外的旧部署。两个独立副本、可信最低序号和外部留档如果同时被管理员倒退，系统无法凭相同历史状态识别后来的事件。禁止此类回退。该边界不包含业务备份和旧许可的同时恢复。

## 隔离复测

在 example-cv-users 目录使用已核依赖、Node 24 和一次性 PG17.12。

~~~sh
node --test tests/display-*.test.mjs tests/company/virtual.test.mjs
S5_PRODUCTION_BUILD=1 npm run build
export EXHIBIT_LAB="$(mktemp -d)"
export GATE_JS="$EXHIBIT_LAB/worker/index.js"
node_modules/.bin/wrangler deploy --dry-run --config exhibit/wrangler.jsonc --outdir "$EXHIBIT_LAB/worker"
node --test tests/exhibit/seed.mjs
node --test tests/exhibit/recovery.mjs
~~~

可用 OLD_USERS_BUILD、MAC_USERS_BUILD 和 GUARD_USERS_BUILD 分别指定已验证的本地 dist 路径，默认都用当前 dist。REQUIRE_EXPIRED=yes 时要求种子短期计划已实际届满。仅隔离环境可运行这些重放。node exhibit/plan.mjs HEAD1 HEAD2 FLOOR 是无写入的事前核对，FLOOR 提供 minimum 与 scope。缺失或不一致时返回 HOLD 及退出码 2；离线没有任何可放行结果。
