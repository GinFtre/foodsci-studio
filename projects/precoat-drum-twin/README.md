# 硅藻土预涂式转鼓真空过滤机 — 3D 精密结构数字孪生

作品集级工业 3D 数字孪生项目，聚焦 **硅藻土预涂式转鼓真空过滤机主机** 的毫米级机械结构拆解、四层同心阶梯工程剖面、旋转错气盘分配阀头、微米级自动进给刮刀与 4 阶段 6 色全流程动态工艺仿真。

## 核心架构

- **空间与结构契约**（单源真相）：
  - `docs/contracts/equipment-tree.json`：锁定 34 个 Blender 导出节点名、12 大核心主机部件、真空分离单元与简略辅助单元坐标基准、旋转/摆动枢轴、无穿模爆炸位移向量及 7 大精密机位预设。
  - `docs/contracts/ports.json`：锁定 6 种科研标准物料色、全部设备接口法兰坐标、法向、管径与防碰撞三维工艺管网路径。
- **3D 资产管线**：Blender 4.5 参数化建模 (`scripts/blender/build_drum_filter.py`) -> Draco GLB 离线加载 (`public/models/precoat_drum_filter.glb` + 本地 `public/draco/`)。
- **前端工程栈**：Vue 3 + TypeScript + Pinia + Three.js + ECharts + Lucide Icons，零外部 CDN 依赖，支持 `base: './'` 纯离线构建部署。

## 坐标系约定

- 世界坐标采用 Three.js 米制右手 **Y-up** 坐标系：
  - 原点 `[0, 0, 0]` 为转鼓真空过滤机主机安装地面正中心；
  - `+X` 指向工艺辅助混料侧，`-X` 指向真空分离单元；
  - `+Y` 垂直向上（转鼓中心轴线位于 `y = 1.65 m, z = 0.00 m`，沿 X 轴水平布置）；
  - `+Z` 指向正前方观察侧（微米刮刀与螺旋输送机位于 `+Z` 侧，正对默认镜头）。
- Blender Z-up 与 Three.js Y-up 换算：`three(x, y, z) = blender(x, z, -y)`（glTF Exporter 自动执行 Y-up 转换）。

## 常用命令

```powershell
# 安装依赖
npm.cmd install

# 本地开发服务器
npm.cmd run dev

# 类型检查 / 单元测试 / 离线生产构建
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
npm.cmd run preview

# Blender 参数化建模与 GLB 合约校验
npm.cmd run blender:build
npm.cmd run verify:glb

# 启动模拟 PLC WebSocket 网关
npm.cmd run mock-plc
```
