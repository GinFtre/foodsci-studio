# 100 L 界面强化脱酸中试装置（三电机反应釜）数字孪生

基于 **Vue 3 + TypeScript + Vite + 原生 Three.js + ECharts + Pinia** 构建的小型化工中试产线数字孪生原型，1:1 还原工艺流程图中的 8 大单元、28 个测点位号与双闭环管网，并预留标准 WebSocket PLC 网关接口。

## 快速启动

```powershell
# 1. 启动前端开发服务 (http://127.0.0.1:5173)
npm.cmd run dev

# 2. （可选）启动本地模拟 PLC WebSocket 网关 (ws://127.0.0.1:8765)
npm.cmd run mock-plc

# 3. 运行工艺与联锁单元测试 / 类型检查 / 生产构建
npm.cmd run test
npm.cmd run typecheck
npm.cmd run build
```

## 面向真实 PLC 的扩展方式

- 所有设备测点与 PLC 地址映射集中在 `src/core/tags.ts`（如 `LI-03 -> DB1.DBD48`、`AI-01 -> DB1.DBD52`）。
- 前端统一依赖 `src/core/dataSource/DataSource.ts` 抽象接口：
  - 默认运行 `LocalSimulator`（本地热力学/脱酸动力学与联锁仿真）。
  - 点击顶栏 **PLC 网关** 即可无刷新切换至 `WebSocketSource`，只需在 `mock-gateway/server.mjs`（或 Python `snap7` / `pymodbus` / `asyncua` / Node-RED）中将真实 PLC 寄存器按相同 JSON 格式推送，即可零改动驱动 3D 场景与 ECharts 曲线。
