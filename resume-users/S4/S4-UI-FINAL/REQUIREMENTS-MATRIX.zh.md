# S4-UI-FINAL 需求追踪矩阵

路径相对于 `example-cv-users/`。浏览器截图及测量位于本机 `.runtime/s4-ui-final/`。表中的结果针对本地 UI 与合成工作区，生产交付以独立部署回执为准。

| 编号 | 确认的设计与涉及文件 | 本地提交 | Chrome / 原生 Safari | 自动化及截图证据 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 01 | 概览提供站点和简历状态、全部栏目、工具及账户入口。沿用资格判断。 `dashboard.tsx`、`dashboard.css` | `8377d4f` | 入口及 390 px 通过 | `dashboard.test.mjs`，`after-a/*-overview*` | PASS |
| 02 | 我的网站按状态、地址和管理分区。未知状态使用中性文案。 `website-workspace.tsx`、`website.css` | `8377d4f` | 中英文、可信闭态及窄屏通过 | `website.test.mjs`，`after-a/*-website*` | PASS |
| 03 | 顶栏语言背景贴合文字，点击区至少 44 × 44 px。 `dashboard.tsx`、`dashboard.css` | `8377d4f` | 点击区、换语言与草稿保护通过 | `s4-ui-final.mjs`，`after-a/*-overview-390-zh.png` | PASS |
| 04 | 普通 AI 入口按交互显示，双语检查收纳到状态提示，核实和灰字采纳保留。 `field-feedback.tsx`、`paired-field.tsx`、`editor.css` | `8e7765e` | 43 字段各 86 项双向断言，展开并确认检查通过 | `bilingual-review.test.mjs`、`s412-ai-assistant.mjs`，`after-b/ai-fields/` | PASS |
| 05 | 编辑器 AI 弹窗分输入与结果，固定关闭与操作，保留目标内容及显式采纳。 `ai-editor.tsx`、`ai-workspace.tsx`、`ai-workspace.css` | `4dad52f` | 两阶段、比较、滚动、返回及焦点恢复通过 | AI 定向回归，`after-c/*-ai-dialog-*` | PASS |
| 06 | 学校 / 机构、专业 / 项目命名，分类默认值留在展示层，AI 使用实际学校名称。 `education-editor.tsx`、`bilingual-review.ts`、`lib/ai/draft.ts` | `8e7765e` 与最终精修提交 | 五个类别、实际字段值及空学校的 AI 来源通过 | `resume-text.test.mjs`、`editor-records.test.mjs`、`ai-assistant.test.mjs`，`after-b/*-education-fields.png` | PASS |
| 07 | 双语长字段跨越两列，短字段维持矩阵。 `paired-field.tsx`、`editor.css`、教育/工作/项目/个人资料编辑器 | `8e7765e` | 长短行及右边界测量通过 | `s4-ui-final.mjs`，`after-b/*-fields.png` | PASS |
| 08 | 草稿删除使用居中确认、保留原记录身份、取消和撤销。 `confirm-draft-deletion.tsx`、`repeatable-editor.tsx` | `8e7765e` 与最终精修提交 | Tab、Shift+Tab、取消、目标 UUID、相邻焦点、未保存及撤销通过 | `editor-records.test.mjs`，`after-b/*-centered-deletion.png` | PASS |
| 09 | 项目共享 URL，原值可选，显式更新两种语言。 `projects-editor.tsx`、`shared-url-field.tsx`、`records.ts`、`preview-model.ts` | `8e7765e` 与最终精修提交 | 旧双值保留、单次显式同步、单边旧值清空后双语预览通过 | `resume-text.test.mjs`、`editor-guide.test.mjs`，`after-b/*-projects-*-url*.png` | PASS |
| 10 | 奖项名称采用纵向双语，年份保留并排及原数据。 `awards-editor.tsx`、`paired-field.tsx` | `8e7765e` | 名称全宽、年份仍双语通过 | 编辑器回归，`after-b/*-awards-fields.png` | PASS |
| 11 | LinkedIn 共享网址，标签与展示设置继续独立。 `site-links-editor.tsx`、`shared-url-field.tsx`、`preview-model.ts` | `8e7765e` 与最终精修提交 | 兼容旧双值、单次保存、单边清空及 390 px 通过 | `site-links-editor.test.mjs`、`resume-text.test.mjs`、`editor-guide.test.mjs`，`after-b/*-links-*-url*.png` | PASS |
| 12 | 历史 UTC 日期范围成组、等高对齐并保留校验。 `history-workspace.tsx`、`history-workspace.css` | `4dad52f` | 日期范围、顺序拒绝及两个尺寸通过 | History 定向回归，`after-c/*-history-dates-*` | PASS |
| 13 | 工作台参数位于两列上方，三个模式的文本框对齐。 `ai-workspace.tsx`、`ai-workspace.css` | `4dad52f` | 三模式、可选事实与 390 px 通过 | AI 定向回归，`after-c/*-ai-{refine,generate,translate}.png` | PASS |
| 14 | 发布示例四状态使用无外框的浅绿当前态。 `publication-panel.css` | `4dad52f` | 四种状态逐项通过 | Publication 定向回归，`after-c/*-publication-*` | PASS |
| 15 | 网站栅格统一与导航分隔线几何定位。 `full-site-preview.tsx`、`public-preview.css` | `808847e` | 两款浏览器各 55 次定位，横线端点最大差 0 CSS px | `s4-ui-final.mjs`，`before/public-reference-1440.png`、`after-d/*-geometry.json` | PASS |
| 16 | 自定义字体枚举，预览内跨面板共享，支持恢复默认。 `preview-appearance.ts`、`site-preview-controls.tsx`、`workspace-draft.tsx` | `808847e` | 两种内容语言、系统字体栈、设置回读及恢复通过 | `preview-appearance-controls.test.mjs`，`after-d/*-custom-fonts-*`、`after-d/*-restore-appearance.png` | PASS |
| 17 | 相关界面的标题、字段、底栏和确认样式精修。 `dashboard.css`、`editor.css`、相关弹窗 | 本矩阵所在提交 | 两种语言各 21 个页面或路由检查；键盘及窄屏通过 | `regression/*-routes.json`，`after-b/`、`after-c/`、`regression/` | PASS |
| 18 | 已验收权限、服务、存储和公开网站范围保持。相关改动仅在 Users UI、局部模型与回归。 | 本矩阵所在提交 | 导航草稿、退出换号和私人状态清理通过 | Users、S2/S4、S3、生产闭态只读核验见验收记录；`regression/` | PASS（本地） |

正式业务准入的剩余事项见 [后续业务准入](DEFERRED-ITEMS.zh.md)。
