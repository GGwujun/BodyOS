# 轻身记（BodyOS）版本迭代记录（CHANGELOG）

本文件记录每个正式发布与规划中版本的产品范围、线上代码 Commit 以及对应的设计方案与 UI 画板档案。每次新版本设计必须基于上一版本基线演进，严禁跨版随意重画。

---

## v1.6.0（2026-12-26 · 运动训练域深度体验重塑 + 全站「去 AI 味」与底栏对齐 + 线上 400 修复）

- **基线版本**：基于 `v1.5.0`（Commit `ae91174`）合入 `v1.5.1` 运动总台与计划总览改版后增量演进
- **设计档案目录**：[docs/releases/v1.6.0/](file:///e:/gwj/BodyOS/docs/releases/v1.6.0/)（含 [v1.5.1 运动重构画板](file:///e:/gwj/BodyOS/docs/releases/v1.5.1/training-redesign.html)）
  - 运动训练域规划：[01-运动训练域UI交互与功能规划.md](file:///e:/gwj/BodyOS/docs/releases/v1.6.0/01-运动训练域UI交互与功能规划.md)
  - Batch 1 增量画板：[ui-diff-batch1.html](file:///e:/gwj/BodyOS/docs/releases/v1.6.0/ui-diff-batch1.html)（预览图：[ui-diff-batch1-preview.png](file:///e:/gwj/BodyOS/docs/releases/v1.6.0/ui-diff-batch1-preview.png)）
- **核心迭代范围**：
  - **线上 Bug 修复**：修复老版本 iOS / 微信 SDK（`2.28.1`）下 `parseDay()` 解析 `YYYY-MM-DDT00:00:00` 产生 `NaN-NaN-NaN` 导致 `GET /food-logs` 报 400 的问题（改用数值构造 `new Date(y, m - 1, d)`，同步收口 `reminder.ts` 与 `training-progress.ts`）。
  - **Batch 1 · 力量训练中（`workout`）与完课战报**：当前负重动作新增 `-5 / -2.5 / +2.5 / +5 kg` 快捷调重条与「同步剩余未做组」；折叠动作单行透出最高重量与估 1RM；悬浮休息条预告下一组目标；大字专注模式显性「余力」与动作名快切；完课战报新增容量对比差值与真实 `BodyMap.tsx` 正/背面刺激肌群分布图。
  - **Batch 2 · GPS 实时有氧（`live`）与历史轨迹复盘（`exercise`）**：新增运动 > 15s 防误触长按 1.2s 结束（充能进度条 + 震动）、GPS 信号胶囊、跑步机收尾里程快选；历史轨迹升级为配速色带折线（快绿 / 均蓝 / 慢橙）与每公里配速横向柱状图。
  - **Batch 3 & 4 · 计划负荷平衡 + 全站去 AI 味 + 视觉对齐**：`plan-build` 新增实时「本周肌群负荷平衡条」；`muscles` 顶部新增恢复摘要条；`weekly-report` 升级为 7 日热量柱图 + 体重曲线 + 单张紧凑要点卡；全站 13 个页面（`plan-share` / `share` / `reminder` / `sync` / `backup` / `kit` / `muscles` / `stats` / `ex-new` / `profile` / `tools` / `assessment`）全面清除 AI 说明书式长文与 3 处图库来源备注；统一 `library` 顶部控件行高圆角，并将二级页底栏 `PageNavigation` 与微信原生 `tabBar` 像素级对齐（文案改为「运动」、高 `50px`、图标 `24px`）。

---

## v1.5.0（2026-12-13 · 开发完成待发版 · 运动与训练体验专项升级 + 解除冷启动拦截）

- **基线版本**：基于 `v1.4.0`（Commit `01fab1b`）增量演进，五大主 Tab 与首页「左环右数」布局锁定不变
- **设计档案目录**：[docs/releases/v1.5.0/](file:///e:/gwj/BodyOS/docs/releases/v1.5.0/)
  - 产品与技术方案：[01-产品与技术方案.md](file:///e:/gwj/BodyOS/docs/releases/v1.5.0/01-产品与技术方案.md)
  - 增量 UI 画板：[ui-diff.html](file:///e:/gwj/BodyOS/docs/releases/v1.5.0/ui-diff.html)（预览图：[ui-diff-preview.png](file:///e:/gwj/BodyOS/docs/releases/v1.5.0/ui-diff-preview.png)）
- **核心迭代范围（4 批次全覆盖运动 + 饮食 + 留存）**：
  - **Batch A · 动作库 & 选动作效率**：动作库改版为「左侧部位竖栏 + 右侧 2 列动作大图卡片 + 心形收藏」，`plan-build` 选动作支持多选批加入 & 顶部实时统计（动作/组数/次数/总容量 kg）
  - **Batch B · 计划三段式与排期推演**：`plan-view` 顶部切为「当前排期 / 我的模板 / 官方模板」，官方模板支持就地展开动作直接开练，排期新增「批量填入」与「未来 14 天排期预览」
  - **Batch C · 运动首页日历与轻运动**：本周运动升级为可点「周/月」日历看当天明细与「补」卡，新增热门轻运动（跳绳/瑜伽/球类）1 点快记 & 阶段勋章进度条
  - **Batch D · 饮食工具提亮与冷启动**：记录页新增「搜食物/红黑榜/查排行/拍配料」快捷条与「今日热量缺口」拆解；`recipes` 支持带图减脂餐一键照吃；引导页增加「跳过」与首页「添加到我的小程序」轻提示

---

## v1.4.0（2026-12-11 · 开发完成待发版 · 数据反哺决策与全场景低摩擦闭环）

- **基线版本**：基于 `v1.3.0`（Commit `5c1db74`）增量演进，已上线 5 大主 Tab 与首页「左环右数」核心布局默认锁定不变
- **设计档案目录**：[docs/releases/v1.4.0/](file:///e:/gwj/BodyOS/docs/releases/v1.4.0/)
  - 产品与技术方案：[01-产品与技术方案.md](file:///e:/gwj/BodyOS/docs/releases/v1.4.0/01-产品与技术方案.md)
  - 增量 UI 画板：[ui-diff.html](file:///e:/gwj/BodyOS/docs/releases/v1.4.0/ui-diff.html)（预览图：[ui-diff-preview.png](file:///e:/gwj/BodyOS/docs/releases/v1.4.0/ui-diff-preview.png)）
- **核心迭代范围（Batch A + B + C 已全部完工）**：
  - **Batch A · 首日激活 & 记餐降摩擦 & 卡点监控**：全站接口卡点/报错上报加强（`client_error` `kind='api'`）、首页新手前 3 天 3 步轻清单（完成后自动隐藏）、拍配料表/营养成分表一键记入三餐、饮水 `+250ml` 直记
  - **Batch B · 周期复盘与自适应校准**：自适应热量校准引擎（`Adaptive TDEE`，平台期/过快掉秤安全微调 + 一键应用）、周报行动卡、记录页「周预算弹性视角（聚餐不崩盘）」
  - **Batch C · 正向反馈与深度对比**：趋势页「体重 × 腰围」双曲线同窗对比、近 30 天脱敏曲线变化海报、力量完课 PR 个人纪录徽章
- **数据库迁移清单（上线前 `prisma migrate deploy` 自动执行）**：
  - `20261211000000_add_custom_calorie_target`（`UserProfile` 新增 `customCalorieTarget Int?`）

---

## v1.3.0（2026-12-09 · 已提审 · 粘性、留存与自然增长）

- **代码里程碑**：Commit `5c1db74`（已推送触发服务端自动部署与 3 条 Prisma 迁移；小程序 `1.3.0` 已提交微信审核，`pkg-exercise` 分包 `1,678.0 KB`）
- **基线版本**：基于 `v1.2.0`（Commit `3a4b743`）增量演进，已上线 5 大主 Tab 主布局默认锁定不变
- **设计档案目录**：[docs/releases/v1.3.0/](file:///e:/gwj/BodyOS/docs/releases/v1.3.0/)
  - 产品与技术方案：[01-产品与技术方案.md](file:///e:/gwj/BodyOS/docs/releases/v1.3.0/01-产品与技术方案.md)
  - 基于 v1.2.0 底板的增量 UI 画板：[ui-diff.html](file:///e:/gwj/BodyOS/docs/releases/v1.3.0/ui-diff.html)（预览图：[ui-diff-preview.png](file:///e:/gwj/BodyOS/docs/releases/v1.3.0/ui-diff-preview.png)）
- **核心迭代范围（Batch A + B + C 已全部完工）**：
  - **Batch A · 核心闭环提效**：我的固定套餐一键记餐（`MealCombo`）、连续记录与断签温和挽回（`Streak`）、运动课表力量/有氧真混排
  - **Batch B · 微信内自然增长**：训练计划微信原生卡片直分享与好友免注册一键导入（`SharedPlan`）、近 30 天阶段成果海报与全站 `share_ref` 拉新归因
  - **Batch C · 留存召回增强**：晚间 20:30 未记轻提醒（已记静默跳过不耗额度）、完课/晚餐后订阅消息额度自然续航（7 天防打扰）
- **数据库迁移清单（上线前 `prisma migrate deploy` 自动执行）**：
  - `20261209000000_add_meal_combo`（新增 `MealCombo`）
  - `20261209010000_add_shared_plan`（新增 `SharedPlan`）
  - `20261209020000_add_evening_reminder`（`TrainingReminder` 扩展晚间提醒 3 列）

---

## v1.2.0（2026-12-08 · 已提审上线，V1.0 完整设计体系首次落地）

- **代码里程碑**：
  - `143e74d` / `19f3ffa`：确立 V1.0 产品与 UI 基线文档及 8 套高保真画板
  - `c7da4dd`：完成五大域（首页 / 记录 / 运动 / 趋势 / 我的）+ 核心内页 V1.0 重构、跨午夜 GPS 轨迹修复、1,324 张动作动图与 `BodyMap.tsx` 完整保留、全站 V1.0 运营埋点与后端 `/analytics/metrics` 决策报表
  - `1f2fdfe`：上线阿里云 `bodyos-api:20261207-1` 并接入 GitHub Actions 自动部署流水线（`.github/workflows/deploy-server.yml`）
  - `3a4b743`：优化分包体积至 `1,657.6 KB` 并提审微信小程序 `1.2.0`
- **基线设计档案**：
  - 总纲文档：[01-产品定位与全站信息架构-V1.0.md](file:///e:/gwj/BodyOS/docs/01-产品定位与全站信息架构-V1.0.md) ～ [04-埋点体系与真机验收清单-V1.0.md](file:///e:/gwj/BodyOS/docs/04-埋点体系与真机验收清单-V1.0.md)
  - 8 套全站高保真 UI 基线画板：[docs/design/page-checklist.md](file:///e:/gwj/BodyOS/docs/design/page-checklist.md)
