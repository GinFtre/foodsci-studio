# FoodSci Studio

食品科学交互工具、工艺流程仿真与工业级 3D 数字孪生作品集。

## 在线体验（GitHub Pages）

- 作品集门户首页：[https://ginftre.github.io/foodsci-studio/](https://ginftre.github.io/foodsci-studio/)
- 100 L 界面强化脱酸中试装置 3D 数字孪生：[https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/](https://ginftre.github.io/foodsci-studio/projects/deacidification-pilot-twin/)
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

---

## 仓库目录结构与扩展约定

```text
foodsci-studio/
├── index.html                                 # 作品集门户静态首页
├── .github/workflows/pages.yml                # GitHub Pages 自动构建与部署工作流
├── projects/
│   └── deacidification-pilot-twin/            # 首个作品：100 L 脱酸中试装置数字孪生
│       ├── assets/source/reactor_pilot_100l.blend
│       ├── docs/                              # 设计规约、空间端口契约与验收报告
│       ├── mock-gateway/                      # 模拟 PLC WebSocket 网关
│       ├── public/                            # Draco 解码器、GLB 模型与自检页
│       ├── scripts/                           # Blender 建模脚本、离线预览与校验脚本
│       └── src/                               # Vue 3 + Three.js + ECharts 源码
└── README.md
```

### 新增作品规范

1. 在 `projects/<project-slug>/` 下创建独立子项目目录，保持依赖与构建配置自治（Vite 项目建议配置 `base: './'` 以兼容子路径部署）。
2. 在 `.github/workflows/pages.yml` 中增加该子项目的构建命令，并将其静态输出拷贝至 `_site/projects/<project-slug>/`。
3. 在根目录 `index.html` 的作品网格中新增对应卡片入口，并在本 `README.md` 补充在线链接与运行说明。
