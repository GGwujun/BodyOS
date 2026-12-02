# UI 改版 · 页面清单

2026-12-02 · 以 `app/src/app.config.ts` 注册为准：**43 页 = 主包 23 + 训练分包 20**。
按「一页一稿」推进；每页先定结构，再落视觉，不整站一起铺。

## 0. 推进顺序

| 批 | 范围 | 理由 |
|---|---|---|
| 1 | 五个 tab：首页、记录、运动、趋势、我的 | 用户每天真正看见的入口，先把骨架定死 |
| 2 | 五 tab 的一级下钻：饮食、有氧、体重、围度、计划、周报、目标设置 | 从首页/记录/运动直接走到的下一步 |
| 3 | 训练执行链：训练中、实时有氧、计划、动作库、训练记录 | 产品最深的域，页多但骨架相同 |
| 4 | 数据与设置：数据源、导出、反馈、同步、备份、提醒 | 低频但必须有样子 |
| 5 | 内容与工具长尾：问答、指标、配料、排行、食谱、测评、分享卡 | 最后收口，别让长尾拖住主路径 |

**当前状态：首页完整功能版已出并精修**——首屏含完成环 + 蛋白/碳水/脂肪宏量 + 三数、下滑四块（体重 / 活动 / 记录 + 周报 / 解读）、五状态、四弹层（饮食 / 体重 / 饮水 / 有氧），见 `pages/home.html` 与 `pages/home-analysis.md`；等拍板后进记录页。

## 1. 五个 tab（5）

| # | 路由 | 页面 | 一句话 |
|---|---|---|---|
| 1 | `pages/home/index` | 首页 | 今天还差什么、下一步点哪：完成环、四快捷、今日清单、训练卡 |
| 2 | `pages/record/index` | 记录 | 今天记过什么：七类目录、今日合计、时间线、补昨天 |
| 3 | `pages/training/index` | 运动 | 今天练什么：计划/草稿/休息日、有氧实时/手动、步数、四个轻入口 |
| 4 | `pages/trends/index` | 趋势 | 往哪走：一张主图 + 本周小结 + 身体数据 + 数据源 |
| 5 | `pages/profile/index` | 我的 | 我是谁、怎么设：资料、目标、偏好、数据与工具 |

## 2. 主包其他页（18）

| # | 路由 | 页面 | 一句话 | 建议批 |
|---|---|---|---|---|
| 6 | `pages/food/index` | 饮食记录 | 拍照/一句话识别、四餐、食物库、当日宏量 | 2 |
| 7 | `pages/exercise/index` | 有氧记录 | 实时记录、手动快记、本机轨迹回放 | 2 |
| 8 | `pages/weight/index` | 体重数据 | 目标进度、BMI、体重/BMI 双曲线、周均值 | 2 |
| 9 | `pages/measure/index` | 围度 | 六部位 + 自建部位、腰臀比、部位曲线 | 2 |
| 10 | `pages/plan/index` | 体重管理方案 | BMR/TDEE、每餐预算、按预算筛食谱 | 2 |
| 11 | `pages/weekly-report/index` | 周报 | 评分、数据四格、7 天记录、下周行动、推送开关 | 2 |
| 12 | `pages/onboarding/index` | 目标设置 | 四类目标、周数、常选 chips、资料回填 | 2 |
| 13 | `pages/data-sources/index` | 数据源 | 微信运动单卡；只在有内容时开 | 4 |
| 14 | `pages/data-export/index` | 数据导出 | 近 90 天体重 + 饮食 CSV | 4 |
| 15 | `pages/feedback/index` | 反馈 | bug/建议、截图、自动带排障上下文 | 4 |
| 16 | `pages/toolbox/index` | 工具箱 | 宫格母门，只放找不到家的工具 | 5 |
| 17 | `pages/qa/index` | 每日一答 | 33 问静态百科，按日期轮换 | 5 |
| 18 | `pages/tools/index` | 身体指标 | BMI + 体脂两个公式器 | 5 |
| 19 | `pages/ingredient/index` | 配料识别 | 拍配料表，AI 按序读成分 + 选购提示 | 5 |
| 20 | `pages/food-rank/index` | 食物排行 | 高热/低热/高蛋白三榜 + 奶茶换算 | 5 |
| 21 | `pages/food-tools/index` | 食物小工具 | A/B 对比、估重参考、红黑榜 | 5 |
| 22 | `pages/recipes/index` | 推荐食谱 | 24 套食谱、一键记为当餐 | 5 |
| 23 | `pages/assessment/index` | 测评 | 10 套本地测评、答题/互斥/离场守卫 | 5 |

## 3. 训练分包（20）

| # | 路由 | 页面 | 一句话 | 建议批 |
|---|---|---|---|---|
| 24 | `pkg-exercise/plan-view/index` | 计划 | 日程/日常、固定周与轮转、请假/改练、周期波次 | 3 |
| 25 | `pkg-exercise/plan-build/index` | 建计划 | 模版/问答/换计划/日常运动四模式一页收口 | 3 |
| 26 | `pkg-exercise/plan-edit/index` | 编排 | 全功能编辑器、TM 覆盖、动作池 | 3 |
| 27 | `pkg-exercise/plan-share/index` | 计划分享 | 计划文本分享（入口在计划页头） | 5 |
| 28 | `pkg-exercise/workout/index` | 训练中 | 执行核心：休息计时、超级组、计时组、RIR、草稿 | 3 |
| 29 | `pkg-exercise/live/index` | 实时有氧 | 全屏地图、GPS 计距、滚动配速、公里分段 | 3 |
| 30 | `pkg-exercise/log-edit/index` | 补录 | 补录打 manual 档、改期同步挪消耗 | 3 |
| 31 | `pkg-exercise/log-history/index` | 训练记录 | 全部日志一天一行、请假日占行、LogCard 三操作 | 3 |
| 32 | `pkg-exercise/exercise-history/index` | 动作记录 | 单动作六指标曲线、3 月/6 月/1 年 | 3 |
| 33 | `pkg-exercise/library/index` | 动作库 | 1324 动作三维筛选、三层搜索、详情带上次/最好/1RM | 3 |
| 34 | `pkg-exercise/muscle-explore/index` | 探索肌肉 | 身体图点肌群、主动肌/协同肌分桶 | 5 |
| 35 | `pkg-exercise/ex-new/index` | 自建动作 | 建动作、部位/肌群、配图 | 5 |
| 36 | `pkg-exercise/muscles/index` | 肌群与恢复 | 三口径染色、计划量 vs 实际量、有效组 | 3 |
| 37 | `pkg-exercise/kit/index` | 我的器材 | 多套器材 profile、配片计算器、步进吸附 | 4 |
| 38 | `pkg-exercise/stats/index` | 训练统计 | 9 视图：热力图、强度、PR、肌群平衡 | 3 |
| 39 | `pkg-exercise/reminder/index` | 提醒 | 开屏 nudge、订阅消息、训练中保屏 | 4 |
| 40 | `pkg-exercise/sync/index` | 同步 | 训练域全量镜像到账号 | 4 |
| 41 | `pkg-exercise/backup/index` | 备份 | 训练数据 ⇄ 文本/文件，离线兜底 | 4 |
| 42 | `pkg-exercise/share/index` | 训练分享卡 | 单次训练画卡 + PR 文案 | 5 |
| 43 | `pkg-exercise/daily-share/index` | 每日分享卡 | 全维度打卡图、3 版式 × 2 内容随机 | 5 |

## 4. 每页交付口径

1. 一页一 HTML：`docs/ui-redesign/pages/<page>.html`，日间 C + 夜间 A 两台手机。
2. 先写清「这页只回答什么问题、主操作是哪颗、缺什么状态」，再画。
3. 视觉只用已定的主题：C 日间（深绿头图、白卡、薄荷底）/ A 夜间（石墨、荧光翡翠）。
4. 文案守三条红线：只报数指路、不写金句、复述标题的行删。
5. 不改 `app/src`，不跑四门，不提交；等首页拍板后再动代码。
