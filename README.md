# FoodSci Studio

> **油脂/功能脂质工艺 × 中试放大 × AI 辅助工业数字孪生作品集**  
> 用真实工艺逻辑与工程契约，把复杂的食品/化工中试装置与分离纯化设备变成**可交互、可拆解、可演练联锁**的在线 3D/2D 工程演示。

**在线体验（GitHub Pages）：**[https://ginftre.github.io/foodsci-studio/](https://ginftre.github.io/foodsci-studio/)

| 作品 02 · 主机总览（亮色摄影棚） | 作品 02 · 四层阶梯工程剖切 | 作品 02 · 精密结构爆炸拆解 |
| :---: | :---: | :---: |
| ![硅藻土预涂式转鼓真空过滤机总览](./projects/precoat-drum-twin/docs/showcase/01-overview-light.png) | ![四层阶梯工程剖切](./projects/precoat-drum-twin/docs/showcase/02-drum-full-cutaway.png) | ![精密结构爆炸拆解](./projects/precoat-drum-twin/docs/showcase/05-exploded-view.png) |

<details>
<summary>展开查看更多 3D 渲染细节（分配阀头 / 刮刀与螺旋输送 / 技术壁垒暗色聚光）</summary>

| 旋转错气盘分配阀头细节 | 微米级刮刀与螺旋输送机 | 技术壁垒暗色聚光模式 |
| :---: | :---: | :---: |
| ![分配阀头细节](./projects/precoat-drum-twin/docs/showcase/03-valve-head-detail.png) | ![刮刀与螺旋细节](./projects/precoat-drum-twin/docs/showcase/04-scraper-screw-detail.png) | ![暗色技术壁垒模式](./projects/precoat-drum-twin/docs/showcase/06-barrier-dark-mode.png) |

</details>

---

## 30 秒速览（面向工艺、中试与研发负责人）

| 维度 | 内容说明 |
| --- | --- |
| **核心场景** | 油脂精炼脱酸 100 L 撬装中试装置、发酵液/细微悬浮物固液分离（硅藻土预涂式转鼓真空过滤机） |
| **解决的真实工程问题** | ① 审查并修正原纸质流程图中的 **5 处关键阀门/泵启停与安全联锁疏漏**；<br>② 降低新人与非专业人员理解复杂内腔（16 扇区滤液流道、旋转错气盘、三电机反应釜）的沟通成本；<br>③ 提供无实体 PLC 条件下可反复演练的 **报警/联锁与启停沙盒** |
| **在线直达入口** | [作品集门户](https://ginftre.github.io/foodsci-studio/) · [01 脱酸中试 3D](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/)（[2D 流程](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/2d-guide/demo_100L_2D.html)） · [02 转鼓过滤 3D](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/)（[2D 图解](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/2d-guide/precoat-drum-filter-guide.html)） |
| **工程化方法** | **单源空间与测点契约**（`equipment-tree.json`、`ports.json`、`tags.ts`）+ Blender 4.5 参数化建模 + Vue 3 / Three.js / ECharts + `vitest` 自动化验收测试 + 预留 WebSocket/Modbus/OPC UA 网关接口 |

> **真实工程边界与 AI 协作说明**
> - **真实工程部分**：工艺流程流向、设备机械结构拆解、管口连接关系、原纸质图纸 5 处纠错逻辑、安全联锁规则（如干运行滞回锁存、真空掉压垮塌演练、水环泵停机防倒灌）均基于工艺原理与工程审查手动锁定为契约文件。
> - **演示仿真部分**：页面内运行的动态温度/酸价/真空度曲线及模拟 PLC 网关数据为**用于教学与交互演示的简化仿真模型**（`LocalSimulator` / `mock-gateway`），**不等同于经工厂标定的严格机理/CFD 模型**；后续可通过标准 `DataSource` 接口无缝替换为真实中试 PLC 数据。
> - **关于 AI 辅助开发**：本项目在前端工程、Blender 脚本与自动化校验中深度结合了 AI 编程助手（相关设计规范与接口契约见 `projects/deacidification-pilot-twin/docs/prompts/`，即 **AI 辅助工程开发 Design Specs**）。工艺审查、结构约束、图纸纠错与最终验收均由作者主导完成。

---

## 作品列表

### 01. 100 L 界面强化脱酸中试装置（三电机反应釜）数字孪生

路径：`projects/deacidification-pilot-twin/` · [在线 3D 演示](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/) · [配套 2D 工艺演示](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/2d-guide/demo_100L_2D.html) · [WebGL 诊断页](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/check.html)

面向油脂/食品精炼中试场景的 Web 3D 数字孪生原型，基于 **Vue 3 + TypeScript + Vite + Three.js + ECharts + Pinia** 与 **Blender 参数化建模** 构建。

**工程与技术亮点**
- **1:1 工艺设备与可拆解精模**：还原 8 大单元设备、三电机反应釜（搅拌/剪切/辅助驱动）、双闭环物料与真空管网，提供可拆解壳体、120° 工程剖切、爆炸视图与 Blender 原始工程文件（`assets/source/reactor_pilot_100l.blend`）。
- **28 路位号遥测、联锁与批次账本**：内建简化热力学/脱酸动力学、安全联锁与报警生命周期引擎，支持多曲线 ECharts 监控、批次账本对标与历史回放。
- **顶部 PFD 工艺导航与贴管流向**：点击 PFD 节点联动三维镜头聚焦，贴管流体特效与现场仪表实时映射工艺状态。
- **标准 PLC 网关接口**：基于 `DataSource` 抽象，可在本地仿真与模拟 PLC WebSocket 网关之间无刷新切换，便于后续对接真实西门子 S7 / Modbus / OPC UA 控制器。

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

路径：`projects/precoat-drum-twin/` · [在线 3D 演示](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/) · [配套 2D 原理图解](https://ginftre.github.io/foodsci-studio/projects/precoat-drum-twin/2d-guide/precoat-drum-filter-guide.html)

面向发酵液、食品/化工细微悬浮物固液分离装备的 3D 精密结构拆解与工艺数字孪生原型，基于 **Vue 3 + TypeScript + Vite + Three.js + ECharts + Pinia** 与 **Blender 4.5 参数化建模（Draco GLB）** 构建，并配套单文件离线 2D 交互原理图解。

**审查并硬编码固化的 5 处原纸质图纸工程纠错**
1. **#01 严重逻辑纠错**：修正预涂收尾步骤误写“打开 `d-3`”的笔误（防原浆倒串污染 2# 硅藻土助剂管路并泄压）。
2. **#02 防串料补全**：补全残液回收阶段“开 `a-3`、关 `a-2`”的互斥联锁（防憋泵过载及脏原浆混入洁净助剂罐）。
3. **#03 关键设备补全**：补全原文字流程漏写的 **5# 滤液泵** 与 6# 真空泵联动启停逻辑（`-60 ~ -85 kPa` 强负压下防分离器满液倒灌）。
4. **#04 支路说明补全**：明确 `1-3` CIP 喷淋冲洗、`2-2` 防沉降旁通及 `5-1 / 5-3` 检修排污阀等辅助支路工程角色。
5. **#05 停机安全补全**：补全停 6# 水环真空泵必关 `6-1` 密封水阀并破真空的联锁（防余负压导致循环水倒灌闷车烧电机）。

**结构与交互亮点**
- **12 大核心主机部件深度剖切与爆炸拆解**：四层阶梯工程剖面（滤饼 → 50 mm 硅藻土预涂层 → 精密滤布 → 16 扇区骨架与 16 根弯曲内置集液管束）、旋转错气盘分配阀头四件套、滚珠丝杠微米级自动刮刀、连续真螺旋滤渣输送机与 U 型槽摆动搅拌耙。
- **四阶段物理仿真与 6 色工艺管网**：覆盖配料、预涂闭路挂层（0→50 mm）、正常连续过滤刮料与残液回收排污全工况，内置真空掉压垮塌联锁演练。
- **6 大技术壁垒 3D 聚光灯联动**：点击 `B-01~B-06` 自动切换最佳剖面机位并高亮核心零件；支持亮/暗双摄影棚光照与 WebSocket PLC 网关切换。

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

## 路线图（规划中）

- [ ] **03 · 分子蒸馏 / 超临界 CO2 萃取工艺数字孪生**：围绕功能性脂质（如 DHA/ARA 藻油精炼、脱酸脱臭与高附加值组分分离纯化）构建工艺流程交互、关键操作窗口（温度/真空度/压力/夹带剂）演示与放大瓶颈说明。

---

## 仓库目录结构与扩展约定

```text
foodsci-studio/
├── index.html                                 # 作品集门户静态首页
├── .github/workflows/pages.yml                # GitHub Pages 自动构建与部署工作流
├── projects/
│   ├── deacidification-pilot-twin/            # 作品 01：100 L 脱酸中试装置数字孪生
│   │   ├── docs/prompts/                      # AI 辅助工程开发 Design Specs 与契约表
│   │   └── ...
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
