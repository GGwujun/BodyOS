# V1.0 正式 UI 画板与 43 路由对照清单

> 更新日期：2026-12-06（V1.0 正式定稿基线）  
> 路由基准：`app/src/app.config.ts` 注册的全量 **43 页 = 主包 23 页 + 训练分包 20 页**。  
> 共享样式：`docs/design/app-ui.css`（日间 C 森绿白卡 + 夜间 A 石墨翡翠）。

---

## 1. 八套 V1.0 权威高保真画板索引（覆盖 36 个核心交互页）

| 画板编号 | 画板文件 | 分析规格书 | 2x 首屏/全景预览图 | 覆盖的页面与核心状态 |
|---|---|---|---|---|
| **Board 01** | `pages/home.html` | `pages/home-analysis.md` | `home-preview-first.png`<br>`home-preview.png` | **首页 (`pages/home`)**：首屏管今天（预算环+三营养素+今日记录合卡+自适应训练卡）+ 下滑半屏看这周 + 夜间态 + 4 大快捷录入弹层 |
| **Board 02** | `pages/record.html` | `pages/record-analysis.md` | `record-preview-first.png`<br>`record-preview.png` | **记录页 (`pages/record`) + 饮食页 (`pages/food`)**：7日翻周补记条、三餐内联明细（「照昨天记」）、身体 `2×2` 自定义宫格、拍照/一句话记餐、当日状态标签 |
| **Board 03** | `pages/training.html` | `pages/training-analysis.md` | `training-preview-first.png`<br>`training-preview.png` | **运动总台 (`pages/training`) + 执行核心链**：力量执行台 (`workout`)、GPS 实时有氧 (`live` / `exercise`)、计划日程 (`plan-view`)、统一运动历史 (`log-history`)、训练统计 (`stats`) |
| **Board 04** | `pages/plan-build.html` | `pages/plan-build-analysis.md` | `plan-build-preview-first.png`<br>`plan-build-preview.png` | **制定与编排计划工作台 (`plan-build` + `plan-edit`)**：推荐模板原地预览、按条件白话定制（含避让部位/静音不跑跳）、自由编排、周几排期、固定周/轮转切换、穿插有氧日 |
| **Board 05** | `pages/exercise-assets.html` | `pages/exercise-assets-analysis.md` | `exercise-assets-preview-first.png`<br>`exercise-assets-preview.png` | **运动深层资产 6 页**：1,324 动作库 (`library`)、动作详情加计划弹层、点选肌肉查动作 (`muscle-explore`)、三口径肌群恢复 (`muscles`)、单动作 6 指标曲线 (`exercise-history`)、训练补录改期 (`log-edit`) |
| **Board 06** | `pages/trends.html` | `pages/trends-analysis.md` | `trends-preview-first.png`<br>`trends-preview.png` | **趋势页 (`pages/trends`) + 围度 (`measure`) + 秒开周报 (`weekly-report`)**：统一时间窗、7日均重双线图、平台期腰围提示、自适应带刻度热量与营养诊断柱状图 |
| **Board 07** | `pages/profile.html` | `pages/profile-analysis.md` | `profile-preview-first.png`<br>`profile-preview.png` | **我的页 v2 (`pages/profile`) + 目标方案 + 器材同步**：首屏档案/三读数/三定额/周报晒图 + 下滑 8 工具/装备/同步客服全目录 + 1屏设目标与三餐方案 (`onboarding` / `plan`) + 我的器材配片器 (`kit`) + 步数/云同步/备份/CSV导出 (`data-sources` / `sync` / `backup` / `data-export` / `reminder`) |
| **Board 08** | `pages/tools-share.html` | `pages/tools-share-analysis.md` | `tools-share-preview-first.png`<br>`tools-share-preview.png` | **体重专项 + 饮食工具 + 晒图海报**：体重与 BMI 标尺周均重 (`weight`)、配料表识别 (`ingredient`)、24套推荐食谱 (`recipes`)、食物对比与手掌估重 (`food-tools`)、营养排行与奶茶糖度 (`food-rank`)、3版式打卡与 PR 海报 (`daily-share` / `share`) |

---

## 2. 其余 7 个轻量表单/静态内容壳规范收口

以下 7 页均为单卡表单或静态问答卡片，不单设异形结构，直接按 `02-视觉系统与交互设计规范-V1.0.md` 与 `pages/tools-share-analysis.md` §2 统一套用 C-Day / A-Night 视觉 Token 落地：
- 主包（5 页）：`pages/toolbox/index`、`pages/tools/index`、`pages/assessment/index`、`pages/qa/index`、`pages/feedback/index`
- 训练分包（2 页）：`pkg-exercise/ex-new/index`、`pkg-exercise/plan-share/index`
