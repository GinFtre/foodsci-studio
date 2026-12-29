# R04 统一参数字典、独立时钟仿真与 PLC 安全中控

> **定位**：对标原手册 E03、E04、F01 与 161 参数字典。本工单将分散在 `src/core/tags.ts`、`ControlPanel.vue`、`LocalSimulator.ts` 与 `mock-gateway/server.mjs` 的位号定义、边界范围和联锁逻辑收拢为单一真源，补齐 SP/PV/联锁限幅解耦、草稿校验、未来 5 min What-if 指令预演、PLC 写入二次确认与独立仿真时钟控制。

---

## 一、可直接复制的提示词

```text
01 建立单一参数字典真源（src/core/paramSchema.ts 或 schema/params.json），合并现有 28 个 P&ID 读点（DB1.DBD0 ~ DB1.DBD108 及 DB1.DBX36.0）与 8 个控制设定点（SP_FEED_VALVE ~ SP_OFFSPEC_RETURN，DB2.DBD0 ~ DB2.DBD20 及开关位 DB2.DBX24.0/24.1），共 36 项参数。每项严格采用六列锁定结构：id（稳定键）、label（中文名）、unit（单位）、default（默认值）、normal（常用运行区间 [min, max]）、allowed（硬安全钳位边界 [min, max]），另附 equipmentId、plcAddress、precision 与 enumMap。硬性禁令：枚举字段（PSV-01、SP_RECYCLE_ENZYME、SP_OFFSPEC_RETURN、activeFault）必须按整数编码读取并在类型层强制约束，严禁作为连续浮点数插值或用裸 > 0.5 散落判断；ControlPanel.vue 与 mock-gateway/server.mjs 必须复用同一份参数字典与 evaluateInterlocks() 联锁函数，彻底消除仿真端与模拟网关的双端阈值漂移。

02 在控制链路与快照结构中严格解耦“设定值 SP / 实测值 PV / 联锁生效后的实际执行值 Effective / 数据质量位 Quality”：
   - PlantSnapshot 扩展 effectiveControls（记录经过防干转与超压联锁限幅后的有效均质转速与进料阀开度）与 tagQuality（ok / stale / bad / disconnected）；
   - ControlPanel.vue 严禁在滑块 @input 时直接下发 writeControl()：改为“本地草稿编辑 → 实时范围与联锁风险校验（区分超出 normal 警示与超出 allowed 拦截）→ 选择立即执行或渐变执行（Ramp，支持 0s / 10s / 30s 线性斜坡）→ 点击确认下发”。
   - 当数据源为 WebSocketSource（真实 PLC 网关模式）时，任何参数写入、故障注入或复位操作必须弹出显式二次确认框（展示位号、PLC 地址、旧值 → 新值、是否触发联锁风险），严禁未经人工确认静默向 PLC 发送写指令。

03 为 LocalSimulator 增加无副作用的确定性沙箱克隆方法 clone() 与未来 5 分钟 What-if 指令预演：用户在控制面板编辑草稿后，可点击“预演未来 5 min”，系统从当前仿真状态克隆两份并行副本——“保持现状组”与“应用草稿组”，同步推进 300 s 仿真时间并在浮层同图对比 AI-01（酸价）、TIC-01（釜温）、LI-03（釜内液位）、PIC-01（真空度）曲线及是否触发联锁告警。硬性禁令：预演取消或关闭弹窗严禁污染主时钟、主历史队列或向网关发送任何报文；只有用户点击“确认并下发”后才将草稿正式提交至主数据源。

04 将 LocalSimulator 改造为与渲染帧率彻底解耦的确定性固定子步仿真内核（固定积分步长 dt = 0.25 s），提供 pause()、resume()、stepOnce()、setSpeed(1 | 5 | 20) 及带 schemaVersion 的 serialize() / deserialize() 接口（序列化状态除内核物理状态与 simTimeSec 外，必须完整包含进行中的 ramp 渐变进度与 batchLedger 累计量，避免中途续算漂移）。在顶部或控制区提供时钟控制条（仿真模式可用，PLC 实时网关模式下自动标注为“实时同步不可变速”并禁用倍速按钮）；仿真步进产生原子只读快照，确保 3D 渲染、现场微屏、ECharts 曲线与联锁告警读取同一 simTimeSec。
```

---

## 二、36 项统一参数字典双层边界锁定表（控制设定点 8 项摘要）

> 其余 28 项读点（`LI-01` 至 `LI-08`、`TI-01` 至 `TI-03`、`PIC-01`、`PI-01`、`PI-02`、`TIC-01` 至 `TIC-03`、`SI-01`、`SI-01A`、`SI-01I`、`PSV-01`、`AI-01` 至 `AI-03`、`MI-01`、`VI-01`、`LG-01`、`LG-02`）完整继承 `src/core/tags.ts` 中的 `id / plcAddress / min / max / lowAlarm / highAlarm / precision`，并补充 `default`、`normal` 与 `allowed` 三字段。

| 控制键 (`ControlTagId`) | 中文名称 | PLC 地址 | 单位 | 默认值 | 常用范围 (`normal`) | 硬边界 (`allowed`) | 枚举 / 说明 |
|---|---|---|---|---|---|---|---|
| `SP_FEED_VALVE` | 原料/预混进料阀 | `DB2.DBD0` | `%` | `55` | `30 ~ 75` | `0 ~ 100` | `PSV-01=1` 时联锁强制归零 |
| `SP_AGITATOR_RPM` | 中轴机械搅拌设定 | `DB2.DBD4` | `rpm` | `140` | `80 ~ 200` | `0 ~ 300` | 对应读点 `SI-01A` |
| `SP_HOMOGENIZER_RPM` | 两侧高速均质设定 | `DB2.DBD8` | `rpm` | `2200` | `1500 ~ 2600` | `0 ~ 3000` | `LI-03 < 25%` 联锁停机，回升 `>= 30%` 解除 |
| `SP_REACTOR_TEMP` | TIC-01 釜温设定 | `DB2.DBD12` | `°C` | `62` | `55 ~ 68` | `35 ~ 90` | `>= 78 °C` 触发酶失活高危告警 |
| `SP_VACUUM_KPA` | PIC-01 真空设定 | `DB2.DBD16` | `kPa` | `-84` | `-90 ~ -70` | `-95 ~ 0` | `> -30 kPa`（设定 `<-40` 时）触发真空不足告警 |
| `SP_DISCHARGE_VALVE` | 反应釜出料阀 | `DB2.DBD20` | `%` | `50` | `25 ~ 70` | `0 ~ 100` | 联动 `reactorOut` 流量与液位平衡 |
| `SP_RECYCLE_ENZYME` | 甘油-酶套用回流 | `DB2.DBX24.0` | 枚举 | `1` | `0 / 1` | `0 / 1` | `0=关闭`, `1=开启`（禁止插值） |
| `SP_OFFSPEC_RETURN` | 不合格油回流切换 | `DB2.DBX24.1` | 枚举 | `0` | `0 / 1` | `0 / 1` | `0=自动判别`, `1=强制切回 S-301`（禁止插值） |

---

## 三、可观测验收要求

1. **单源真相与联锁一致性验收**：编写单元测试校验 36 项参数无重复 `id`、无重复 `plcAddress`、每项满足 `allowed[0] <= normal[0] <= default <= normal[1] <= allowed[1]`；对 `LocalSimulator` 与 `mock-gateway/server.mjs` 输入相同故障序列（`LOW_LEVEL_DRY_RUN` 降至 24% 再回升至 28% 保持锁存、升至 31% 才解锁），两端防干转迟滞状态与报警 ID 完全一致。
2. **草稿校验与 PLC 二次确认验收**：在 `ControlPanel` 拖动 `SP_REACTOR_TEMP` 至 `82 °C`（超 `normal` 但未超 `allowed`），未点击确认前 `snapshot.controls.SP_REACTOR_TEMP` 保持 `62 °C` 不变；切至 `PLC 网关` 模式提交时必须弹出二次确认弹窗，点击取消后 WebSocket 帧捕获数为 `0`。
3. **What-if 预演零污染对照验收**：当前主时钟位于 `simTimeSec = 100 s`，打开“预演未来 5 min”将 `SP_HOMOGENIZER_RPM` 降至 `600 rpm`，预演图清晰显示酸价 `AI-01` 逐步攀升超标；点击取消后，核对主时钟仍为连续推进且 `SP_HOMOGENIZER_RPM` 与历史点未被预演结果改写。
4. **确定性时钟对照验收**：从同一初态分别以“连续单步 `step(0.25)` 240 次”与“按 `setSpeed(20)` 速率推进 12 个 250 ms 虚拟 tick（等价 60 s 仿真 / 240 个固定子步，不依赖真实墙钟抖动）”推进，终态核心读点（`LI-03 / TIC-01 / AI-01 / PIC-01`）数值在浮点误差 `< 1e-6` 内严格一致。

---

## 四、工程代码定位

- `src/core/tags.ts`（重构为统一 36 项参数字典或引用 `src/core/paramSchema.ts`）
- `src/core/interlock.ts`（共享给 `LocalSimulator` 与 `mock-gateway/server.mjs`）
- `src/core/dataSource/DataSource.ts`
- `src/core/dataSource/LocalSimulator.ts`
- `src/core/dataSource/WebSocketSource.ts`
- `mock-gateway/server.mjs`
- `src/components/ControlPanel.vue`
- `src/components/PreviewModal.vue`（新增：What-if 未来 5 min 对照预演与 PLC 二次确认弹窗）
- `src/stores/plantStore.ts`
