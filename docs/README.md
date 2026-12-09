# 轻身记（BodyOS）V1.0 正式产品与 UI 设计文档中心

> 定稿日期：2026-12-06  
> 基线说明：本目录为轻身记 **第一个正式版本（V1.0）的产品与 UI 设计唯一权威基线（Single Source of Truth）**。早期探索阶段的零散草稿与旧版视觉稿已清理归档，后续所有功能改造、视觉实现与版本迭代均以此为准。

---

## 1. 核心基线文档（按阅读顺序）

1. **[01-产品定位与全站信息架构-V1.0.md](./01-产品定位与全站信息架构-V1.0.md)**
   - 产品核心理念、7 条永久裁决红线（零社交、零鸡汤、前端零 AI 字眼、保留 GPS 有氧等）、五大主 Tab 职责边界、全站 43 个注册路由全量映射表。
2. **[02-视觉系统与交互设计规范-V1.0.md](./02-视觉系统与交互设计规范-V1.0.md)**
   - **C-Day（日间森绿白卡）× A-Night（夜间石墨翡翠）** 双轨 Token 色板、字号与等宽数字排版规则、右上角微信原生胶囊避让、弹层 `ScrollView` 规范、全站交互语法三定律与自然白话文案表。
3. **[03-五大域功能规格与改造路线-V1.0.md](./03-五大域功能规格与改造路线-V1.0.md)**
   - 首页、记录、运动、趋势、我的五大域及重点内页的完整功能规格、现网必修 Bug 清单（跨零点轨迹消失、深色隐形字、周报慢查询等）与分 5 批代码落地路线图。
4. **[04-埋点体系与真机验收清单-V1.0.md](./04-埋点体系与真机验收清单-V1.0.md)**
   - 激活与核心闭环埋点口径、四道自动化工程验证门、上线前 iOS/Android 浅深双态真机验收 Checklist。

---

## 2. V1.0 高保真 UI 画板库（`./design/`）

- **画板与 43 路由总表**：[design/page-checklist.md](./design/page-checklist.md)
- **共享视觉样式表**：[design/app-ui.css](./design/app-ui.css)
- **八套分域高保真 HTML 画板与逐页设计分析**：
  1. **首页**：[home.html](./design/pages/home.html) · [home-analysis.md](./design/pages/home-analysis.md) · [2x 首屏预览](./design/pages/home-preview-first.png)
  2. **记录与饮食**：[record.html](./design/pages/record.html) · [record-analysis.md](./design/pages/record-analysis.md) · [2x 首屏预览](./design/pages/record-preview-first.png)
  3. **运动总台与执行链**：[training.html](./design/pages/training.html) · [training-analysis.md](./design/pages/training-analysis.md) · [2x 首屏预览](./design/pages/training-preview-first.png)
  4. **训练计划制定与编排工作台**：[plan-build.html](./design/pages/plan-build.html) · [plan-build-analysis.md](./design/pages/plan-build-analysis.md) · [2x 首屏预览](./design/pages/plan-build-preview-first.png)
  5. **运动深层资产（动作库/点选肌肉/肌群恢复/动作曲线/补录）**：[exercise-assets.html](./design/pages/exercise-assets.html) · [exercise-assets-analysis.md](./design/pages/exercise-assets-analysis.md) · [2x 首屏预览](./design/pages/exercise-assets-preview-first.png)
  6. **趋势、围度与秒开周报**：[trends.html](./design/pages/trends.html) · [trends-analysis.md](./design/pages/trends-analysis.md) · [2x 首屏预览](./design/pages/trends-preview-first.png)
  7. **我的页（全功能分区收纳）+ 一屏目标 + 器材配片 + 同步导出**：[profile.html](./design/pages/profile.html) · [profile-analysis.md](./design/pages/profile-analysis.md) · [2x 首屏预览](./design/pages/profile-preview-first.png)
  8. **体重专项、饮食工具与零鸡汤打卡海报**：[tools-share.html](./design/pages/tools-share.html) · [tools-share-analysis.md](./design/pages/tools-share-analysis.md) · [2x 首屏预览](./design/pages/tools-share-preview-first.png)

---

## 3. 品牌视觉资产（`./brand/`）

- 官方矢量与多尺寸图标：`qingshenji-logo.svg`、`qingshenji-logo-1024.png`、`qingshenji-logo-512.png`、`qingshenji-logo-144.png`。


---

## 4. 版本迭代记录与增量设计档案（`./releases/`）

- **总版本记录**：[CHANGELOG.md](./CHANGELOG.md)（每次发版与规划均在此登记版本号、Commit 与档案链接）
- **v1.3.0（规划中 · 粘性、留存与自然增长）**：
  - [01-产品与技术方案.md](./releases/v1.3.0/01-产品与技术方案.md)
  - [ui-diff.html](./releases/v1.3.0/ui-diff.html) · [2x 增量标注预览图](./releases/v1.3.0/ui-diff-preview.png)
