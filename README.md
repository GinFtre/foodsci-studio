# FoodSci Studio

食品科学交互工具、工艺流程仿真与工业级 3D 数字孪生作品集。

## 在线体验（GitHub Pages）

- 作品集门户首页：[https://ginftre.github.io/foodsci-studio/](https://ginftre.github.io/foodsci-studio/)
- 01 · 100 L 界面强化脱酸中试装置 3D 数字孪生：[https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/)
- 01 配套 · 100 L 界面强化脱酸 2D 工艺流程演示：[https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/2d-guide/demo_100L_2D.html](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/2d-guide/demo_100L_2D.html)
- 02 · 硅藻土预涂式转鼓真空过滤机 3D 精密结构数字孪生：[https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/)
- 02 配套 · 硅藻土转鼓过滤系统 2D 交互原理图解：[https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/2d-guide/precoat-drum-filter-guide.html](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/2d-guide/precoat-drum-filter-guide.html)
- 离线资源与 WebGL 渲染诊断页：[https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/check.html](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/check.html)

---

## 作品列表

### 01. 100 L 界面强化脱酸中试装置（三电机反应釜）数字孪生

路径：`projects/deacidification-pilot-twin/`

面向油脂/食品精炼中试场景的 Web 3D 数字孪生原型，基于 **Vue 3 + TypeScript + Vite + Three.js + ECharts + Pinia** 与 **Blender 参数化建模** 构建。

**核心亮点**
- **1:1 工艺设备与可拆解精模**：还原 8 大单元设备、三电机反应釜（搅拌/剪切/辅助驱动）、双闭环物料与真空管网，提供可拆解壳体、剖切视图、爆炸视图与 Blender 原始工程文件（`assets/source/reactor_pilot_100l.blend`）。
- **28 路位号遥测与工艺动力学仿真**：内建热力学/脱酸动力学、安全联锁与报警生命周期引擎，支持多曲线 ECharts 监控、批次账本对标与历史回放。
- **顶部 PFD 工艺导航与贴管流向**：点击 PFD 节点联动三维镜头聚焦，贴管流体特效与现场仪表实时映射工艺状态。
- **标准 PLC 网关接口**：基于 `DataSource` 抽象，可在本地仿真与模拟 PLC WebSocket 网关之间无刷新切换，便于后续对接真实西门子/Modbus/OPC UA 控制器。

#### 本地运行与联调命令

```powershell
cd projects/deacidification-pilot-twin

# 安装依赖
npm ci

# 启动前端开发服务 (http://127.0.0.1:5173)
npm run dev

# 生产构建（输出至 dist/）
npm run build

# 启动离线静态预览服务（加载构建产物与本地 Draco/GLB 资产）
npm run offline-preview

# 启动本地模拟 PLC WebSocket 网关 (ws://127.0.0.1:8765)
npm run mock-plc

# 类型检查与工艺/联锁单元测试
npm run typecheck
npm run test
```

### 02. 硅藻土预涂式转鼓真空过滤机 3D 精密结构数字孪生

路径：`projects/precoat-drum-twin/`

面向发酵液、食品/化工细微悬浮物固液分离装备的 3D 精密结构拆解与工艺数字孪生原型，基于 **Vue 3 + TypeScript + Vite + Three.js + ECharts + Pinia** 与 **Blender 4.5 参数化建模（Draco GLB）** 构建，并配套科研出版级 2D 交互原理图解。

**核心亮点**
- **12 大核心主机部件深度剖切与爆炸拆解**：构建四层阶梯工程剖面（滤饼 → 50 mm 硅藻土预涂层 → 精密滤布 → 16 扇区骨架与 16 根弯曲内置集液管束）、旋转错气盘分配阀头四件套（分级实体滑移与 4 肾形腔道色标）、滚珠丝杠微米级自动刮刀、连续真螺旋滤渣输送机与 U 型槽摆动搅拌耙。
- **四阶段物理仿真与 6 色工艺管网**：完整驱动配料、预涂闭路挂层（0→50 mm 增厚）、正常连续过滤刮料（微米削薄消耗与 `4-1` 截止阀液位平衡）、残液回收排污全工况，内置真空掉压垮塌联锁演练与 5 处原纸质图纸工程纠错。
- **6 大技术壁垒 3D 聚光灯联动**：点击 `B-01~B-06` 技术壁垒卡片自动切换最佳剖面机位并高亮对应核心零件；支持亮/暗双摄影棚光照与标准 WebSocket PLC 网关切换。
- **配套 2D 交互图解与作品集高清渲染图**：内置 `public/2d-guide/precoat-drum-filter-guide.html` 单文件离线交互讲解页与 6 张 `docs/showcase/*.png` 3D 渲染展示图。

#### 本地运行与联调命令

```powershell
cd projects/precoat-drum-twin

# 安装依赖并启动前端开发服务
npm ci
npm run dev

# 生产构建（输出至 dist/）
npm run build

# 启动模拟 PLC WebSocket 网关 / 运行校验与单元测试
npm run mock-plc
npm run typecheck
npm run test
```

---

## 仓库目录结构与扩展约定

```text
foodsci-studio/
├── index.html                                 # 作品集门户静态首页
├── .github/workflows/pages.yml                # GitHub Pages 自动构建与部署工作流
├── projects/
│   ├── deacidification-pilot-twin/            # 作品 01：100 L 脱酸中试装置数字孪生
│   └── precoat-drum-twin/                     # 作品 02：硅藻土预涂式转鼓真空过滤机 3D 数字孪生
│       ├── assets/source/precoat_drum_filter.blend
│       ├── docs/                              # 空间端口契约与 6 张作品集高清展示图
│       ├── mock-gateway/                      # 模拟 PLC WebSocket 网关
│       ├── public/                            # Draco 解码器、GLB 模型与 2D 离线原理图解
│       ├── scripts/                           # Blender 4.5 参数化建模与 GLB 校验脚本
│       └── src/                               # Vue 3 + Three.js + ECharts 源码
└── README.md
```

### 新增作品规范

1. 在 `projects/<project-slug>/` 下创建独立子项目目录，保持依赖与构建配置自治（Vite 项目建议配置 `base: './'` 以兼容子路径部署）。
2. 在 `.github/workflows/pages.yml` 中增加该子项目的构建命令，并将其静态输出拷贝至 `_site/projects/<project-slug>/`。
3. 在根目录 `index.html` 的作品网格中新增对应卡片入口，并在本 `README.md` 补充在线链接与运行说明。
