# 轻身记（BodyOS）

> 个人饮食、运动与身体变化管家微信小程序 · **V1.0 正式产品与 UI 设计基线**

轻身记（BodyOS）以 **「记录零负担、反馈讲人话、工具不打扰」** 为核心理念，打通三餐营养记录、力量训练计划与自动渐进、GPS 实时有氧、身体围度与趋势诊断全链路。

---

## 1. 仓库目录结构

```text
BodyOS/
├── app/                     # 微信小程序前端（Taro 3.6 + React 18 + TypeScript + Sass）
│   ├── src/pages/           # 主包 23 个页面（五大主 Tab：首页 / 记录 / 运动 / 趋势 / 我的 及一级内页）
│   ├── src/pkg-exercise/    # 训练独立分包 20 个页面（计划编排、训练中、GPS 有氧、1324 动作库、器材配片等）
│   └── scripts/             # 领域引擎与 UI 约束冒烟测试集（smoke-*.mjs）
├── server/                  # 后端服务（Express + Prisma + PostgreSQL + 计算引擎）
├── docs/                    # V1.0 正式产品与 UI 设计体系文档中心（唯一权威基线）
│   ├── README.md            # 设计与产品文档总索引
│   ├── 01-产品定位与全站信息架构-V1.0.md
│   ├── 02-视觉系统与交互设计规范-V1.0.md
│   ├── 03-五大域功能规格与改造路线-V1.0.md
│   ├── 04-埋点体系与真机验收清单-V1.0.md
│   ├── brand/               # 轻身记官方 Logo 矢量与多尺寸资产
│   └── design/              # 8 套高保真 HTML 画板 + 逐页规格分析 + 2x 预览图（全 43 页闭环）
├── AGENTS.md                # AI Agent 开发守则、产品红线与完工验证门规范
└── CLAUDE.md                # Claude Code 专用指引入口
```

---

## 2. V1.0 产品与 UI 设计基线导航

后续一切功能迭代与界面改造均基于 `docs/` 下的 V1.0 正式基线：

- **总索引**：[docs/README.md](./docs/README.md)
- **信息架构与 43 路由映射**：[01-产品定位与全站信息架构-V1.0.md](./docs/01-产品定位与全站信息架构-V1.0.md)
- **C-Day / A-Night 双轨视觉规范**：[02-视觉系统与交互设计规范-V1.0.md](./docs/02-视觉系统与交互设计规范-V1.0.md)
- **五大域功能细节与 5 批改造路线**：[03-五大域功能规格与改造路线-V1.0.md](./docs/03-五大域功能规格与改造路线-V1.0.md)
- **高保真 UI 画板清单（8 套全量覆盖）**：[docs/design/page-checklist.md](./docs/design/page-checklist.md)

---

## 3. 本地开发与质量验证门

### 3.1 后端服务 (`server/`)
```bash
cd server
npm install
npx prisma migrate dev
npm run dev          # 启动本地 API 服务 (默认 :3000)
npm run typecheck    # TypeScript 类型检查
npm test             # 运行计算引擎与路由单测
```

### 3.2 小程序前端 (`app/`)
```bash
cd app
npm install
npm run dev:weapp    # 监听编译微信小程序产物至 app/dist

# 提交前必跑四道质量验证门：
npx tsc --noEmit     # 1. 类型检查 0 报错
npm run build:weapp  # 2. 小程序生产构建 0 报错
npm run smoke        # 3. 领域与交互冒烟脚本全绿
# 4. 确认 app/dist/**/*.wxss 无 '*' 通配选择符
```
