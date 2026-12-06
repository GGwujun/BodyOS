# 轻身记 · 体重专项、高频饮食工具与打卡海报内页群重构分析（附 43 页全量收口规范）

> 更新日期：2026-12-06  
> 专版画板覆盖：`pages/weight/index`、`pages/ingredient/index`、`pages/recipes/index`、`pages/food-tools/index`、`pages/food-rank/index`、`pkg-exercise/daily-share/index`、`pkg-exercise/share/index`  
> 统一表单/内容壳同步覆盖：`pages/tools/index`、`pages/assessment/index`、`pages/qa/index`、`pages/toolbox/index`、`pages/feedback/index`、`pkg-exercise/plan-share/index`、`pkg-exercise/ex-new/index`

---

## 1. 6 大重点工具与分享内页的重构升级点

1. **体重与 BMI 专项页 (`pages/weight`)**：
   - **痛点**：现网把「体重曲线」和「BMI 曲线」上下连摆两张走势几乎一模一样的折线图（身高不变时 BMI 与体重完全线性同构），把最有价值的「周均重对比账单」挤到了屏幕最底下。
   - **方案**：合并为单张 `[体重 kg | BMI 指数]` 切换曲线卡 + 直观 **BMI 健康标尺条 (`18.5–24.0` 标准区游标)**，让 **近 6 周均重对比表（过滤单日水分波动的真指标）** 在首屏清晰可见。
2. **配料表识别 (`pages/ingredient`)**：
   - **痛点**：识别完只列文字序号，买完零食如果想吃还得退回记录页重输一遍。
   - **方案**：前 3 位主配料醒目高亮，顶部直接给出 **选购红绿灯速判（隐形糖排位 / 反式脂肪 / 控量建议）**，底部补齐 **`顺手记入今日饮食 ›`** 闭环入口。
3. **24 套推荐食谱 (`pages/recipes`)**：
   - 新增 **「适配我的单餐预算 ✓」** 快捷过滤芯片，与用户在「我的」设定的每日热量预算打通；详情弹层保留供能比圆环、克数做法与选餐次一键记入。
4. **食物对比估重 (`food-tools`) + 营养排行与查奶茶 (`food-rank`)**：
   - 对比卡突出胜出项绿标（`热量更低 / 蛋白更高`），奶茶四档糖度热量表补上「≈ 慢跑分钟数 / 米饭碗数」体感换算，一眼劝退全糖奶盖。
5. **每日打卡海报与训练 PR 分享卡 (`daily-share` + `share`)**：
   - 严守「只报数、零鸡汤」准则，统一提供 **森系深绿 / 暖白纸感 / 暗夜翡翠** 三套高质感版式，清晰呈现当日热量达成、蛋白克数、训练容量与新 PR 徽章。

---

## 2. 剩余 7 个轻量表单/静态内容页统一落地规范（不另起异形结构）

以下 7 页均为标准「单卡表单 / 问答卡片」结构，代码落地时直接套用全站统一 Token（C-Day 白卡薄荷底 / A-Night 石墨翡翠 + 胶囊安全顶栏 + 最小字号 ≥11px + 实心主操作按钮）：
- `pages/toolbox/index`：复用 `我的` 页同款圆角图标宫格分组。
- `pages/tools/index`：BMI 与海军围度体脂公式双 Tab 计算卡，自动回填用户档案身高体重。
- `pages/assessment/index`：10 套测评列表 + 单题进度条答题卡 + 未答完离场提醒守卫。
- `pages/qa/index`：33 问减脂百科搜索与分类折叠卡，去 AI 腔白话排版。
- `pages/feedback/index`：问题/建议双分类 + 截图九宫格 + 自动附带路由与版本上下文说明。
- `pkg-exercise/ex-new/index`：自建动作名称/部位/器械/计重方式表单卡。
- `pkg-exercise/plan-share/index`：训练计划纯文本排版预览与一键复制按钮。
