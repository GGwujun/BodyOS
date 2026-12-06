# AGENTS.md — 轻身记（BodyOS）AI 研发与设计执行规范

本文件是所有 AI 编程助手（Antigravity / Claude Code / Cursor / Codex）在本仓库工作的全局守则。任何需求分析、UI 修改、功能迭代或缺陷修复开始前，必须先遵守本规范。

---

## 1. 权威设计与产品基线（Single Source of Truth）

本项目已完成 **V1.0 正式产品与 UI 设计定稿**，一切界面结构、视觉色值、交互流与文案均以 `docs/` 目录为准：

- **文档总入口**：`docs/README.md`
- **产品边界与 43 路由表**：`docs/01-产品定位与全站信息架构-V1.0.md`
- **视觉 Token 与交互规范**：`docs/02-视觉系统与交互设计规范-V1.0.md`
- **五大域功能规格与改造批次**：`docs/03-五大域功能规格与改造路线-V1.0.md`
- **埋点与真机验收清单**：`docs/04-埋点体系与真机验收清单-V1.0.md`
- **8 套高保真 UI 画板（全 43 页闭环）**：`docs/design/page-checklist.md` 与 `docs/design/pages/*.html`（含同名 `-analysis.md` 与 `-preview*.png`）

> **铁律**：修改任何现有页面或新增功能模块前，必须先查阅 `docs/design/pages/` 下对应的 HTML 画板与 `-analysis.md`，严禁脱离 V1.0 设计语言自行拼凑新样式或擅自删减已确认保留的功能入口（尤其是「我的」页的 20 项个人中心能力）。

---

## 2. 产品红线与白话文案纪律

1. **不做社交与社区**：不做动态流、评论点赞；排行榜在周活 ≥ 500 前不开放。
2. **零鸡汤口号**：严禁出现「自律让你更自由」等激励标语；只陈述客观记录数据与可执行的下一步建议。
3. **前端零 AI 字眼**：用户可见界面文案严禁出现 `AI`、`智能`、`大模型`、`智谱` 等词汇（内部代码变量与埋点事件名 `ai_*` 除外）；统一使用「拍照记餐」「一句话记餐」「拍配料表看成分」「按条件定制」。
4. **去产品黑话与 AI 腔**：禁止使用「饮食账本」「膳食矩阵」「热量敞口」等生硬词，统一使用日常自然中文（如「三餐记录」「还可吃 X kcal」「本周达成」）。
5. **保留核心资产**：保留前台 GPS 实时有氧记录（`pkg-exercise/live`）；底栏五大主 Tab 固定为 **`首页 · 记录 · 运动 · 趋势 · 我的`**。

---

## 3. 视觉系统与微信小程序工程铁律

1. **双轨主题 Token（禁止裸色值）**：
   - 日间 **C-Day**（薄荷灰白底 `#F4F7F4` + 纯白卡 `#FFFFFF` + 深林绿 `#0E7A5D`）与夜间 **A-Night**（石墨底 `#0B120F` + 深墨卡 `#131D19` + 荧光翡翠 `#35E0A1`）。
   - 页面样式必须取自 `app/src/styles/variables.scss` 与 `tokens.scss`；原生导航与 `tabBar` 必须同步维护 `app/src/theme.json`。
2. **微信右上角胶囊安全区与底栏避让（绝对红线）**：
   - 微信小程序右上角永远固定悬浮官方胶囊按钮（转发/关闭），**全站任何页面、全屏抽屉或吸顶条严禁在顶栏右上角放置任何功能按钮、关闭叉号或图标**（所有页面级次要操作一律下沉至标题下一行或卡片头部）。
   - 自定义导航页（`navigationStyle: 'custom'`）必须通过 `Taro.getMenuButtonBoundingClientRect()` 动态读取胶囊真实 `top / height / left`（严禁写死固定像素，以兼容各款 iPhone 灵动岛与安卓异形屏），确保左侧标题/返回区右边界 `<= menuRect.left - 12px`。
   - 原生导航页（默认 `navigationStyle: 'default'`）直接复用微信原生返回箭头与标题，不在页面顶部重画一套假顶栏。
   - 吸底栏与弹层必须抬高 `env(safe-area-inset-bottom)`；若底部弹层高度接近全屏，其顶部最高不得超过胶囊下沿（`menuRect.bottom + 8px`）；主 Tab 页弹层须配合 `useTabBarMask`。
   - **保留运动核心视觉资产**：施工动作库（`library`）、点选肌肉（`muscle-explore`）与肌群恢复（`muscles`）时，必须 100% 保留现网 1,324 张真实动作 GIF 动图（含版权署名）与 `BodyMap.tsx` 正背面精细解剖多边形 Canvas 图，严禁简化为文字块或示意小人。
3. **Taro / 小程序高频避坑规则**：
   - **弹层滚动**：底部弹层根滚动节点必须用 `<ScrollView scrollY>`，且 `flex / gap` 布局必须写在内部 `__inner` 容器上。
   - **条件事件**：严禁写 `onClick={cond ? fn : undefined}`，必须使用 `@/utils/taro-events` 的 `onIf(cond, fn)`，防止触发 Taro 子树事件丢失 Bug。
   - **本地日期**：业务日历天一律使用 `@/utils/date` 的 `todayStr()`，严禁使用 `toISOString().slice(0, 10)`（东八区 00:00–08:00 会错算成前一天）。
   - **路由跳转**：统一走 `@/utils/nav` 的 `navigate` / `switchTab`（含防连点与异常兜底）。
   - **字号与排版**：中文最小字号 `11px`；数字容器统一加 `font-variant-numeric: tabular-nums`；禁用 `SimSun` 宋体；正式 UI 不用彩色 Emoji 充当图标。

---

## 4. 完工验证门（如实执行，零容忍口头宣称）

每次修改代码交付前，必须实际运行并汇报以下验证结果：

1. **前端类型检查**：`cd app && npx tsc --noEmit`（0 错）
2. **小程序生产构建**：`cd app && npm run build:weapp`（0 错）
3. **冒烟测试全集**：`cd app && npm run smoke`（或执行 `scripts/smoke-*.mjs` 全绿）
4. **WXSS 通配符检查**：扫描 `app/dist/**/*.wxss` 确保无 `*` 通配选择符
5. **后端检查（若改动 `server/`）**：`cd server && npm run typecheck && npm test`（全绿）
