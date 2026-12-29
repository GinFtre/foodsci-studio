# R01 Blender 精致建模、可拆解壳体与 GLB 可重复构建链

> **定位**：对标原手册 B/C 章 + A04 + H01。本工单规定 100 L 脱酸中试装置 8 台工艺设备与撬装平台的 Blender Python（`bpy`）参数化精模规范、A04 四级可拆解对象树、120° 工程半剖与爆炸拆解结构，以及 Draco GLB 可重复构建与自动校验门禁。

---

## 一、可直接复制的提示词

```text
01 以本机已实测通过的 Blender 4.5.10 LTS 为唯一构建版本基准（绝对路径默认 C:\Program Files\Blender Foundation\Blender 4.5\blender.exe，支持通过环境变量 BLENDER_BIN 覆盖，不依赖系统 PATH）。在独立脚本目录 scripts/blender/ 下编写可重复执行的无头 Blender Python 构建脚本（build_pilot_plant.py，统一以 & "$BLENDER" --background --python scripts/blender/build_pilot_plant.py 一键运行），依据 docs/prompts/contracts/equipment-tree.json 与 ports.json 生成可编辑源文件 assets/source/reactor_pilot_100l.blend 及网页运行产物 public/models/reactor_pilot_100l.glb。严禁依赖手工鼠标微调且无脚本复现的孤立资产；每次生成同步输出构建清单 public/models/manifest.json（含 Blender 4.5.10 LTS 版本号、脚本哈希、节点数、关键设备包围盒与端口实测坐标）。

02 按工业精模标准重建 8 台设备与撬装底座：所有压力/常压容器采用标准椭圆封头（带直边段与焊接过渡）、配对螺栓法兰（带均匀阵列螺栓与垫片）、落地支腿底板与加强筋、夹层真空平台护栏与直爬梯、撬块防溢围堰。严格按 A04 四级层级拆分节点（Unit → Equipment → Movable → Port），严禁将“可拆前向 120° 半剖外壳、外加热夹套、顶盖与三电机组件、旋转轴系、玻璃视窗框、在线探头、静态支架”合并为单一网格；所有旋转件（中轴搅拌桨、左右高速剪切定转子、预混/回收搅拌轴）的局部原点 Pivot 必须精确归位于旋转轴心，导出前统一 Apply Scale、校核外法线并做 360° 旋转防穿壳校核。

03 为核心展示设备建立真正的“可拆解内部结构”而非全局半透明糊化：
   - R-201（100 L 三电机反应釜）：拆为四套独立节点组——(1) 外加热夹套壳体拆成“后 240° 固定壳 + 前 120° 可拆半壳”并内建螺旋伴热盘管；(2) 内釜筒身拆成“后 240° 固定壳 + 前 120° 可拆半壳”，顶盖封头与三台顶置电机（中轴低速减速电机 + 两侧带散热筋高速均质电机及机械密封）绑定为可整体沿 +Y 垂直上提 0.80 m 的爆炸拆解组；(3) 内部乳化液柱保留占位节点或交由前端按 LI-03 驱动；(4) 核心内件包含中轴锚式/双层折叶桨、双侧开槽定转子高剪切头、侧插 AI-01/AI-02/AI-03 探头套管、釜底 MI-01/VI-01 探头及顶部 PSV-01 弹簧式安全阀（阀芯可沿轴向抬升）。
   - S-301 / S-302（一/二级静置分层罐）：保留正面垂直玻璃视窗框与分相标尺基准面（LG-01/LG-02），外夹套与近侧筒壁支持前 120° 工程半剖，内部补建进料防冲挡板、中侧抽油伸入管（对齐油相抽出口）与锥底排酶口，确保剖开后清晰展示下层甘油-酶与上层脱酸油的双相分界面。

04 配置本地离线 Draco 压缩与解码链路：在 Blender 4.5.10 LTS 无头导出中直接调用内置 Draco（extern_draco.dll，经实测可用）配合 bpy.ops.export_scene.gltf 导出 GLB，开启法线与切线/UV 保留、自定义属性（equipmentId/layer/movableAxis/portId）随节点写入 glTF extras；前端 public/draco/ 放置本地离线 Draco 解码器文件，严禁加载任何外网 CDN 解码脚本。编写 Node 自动化校验脚本 scripts/verify_glb.mjs 检查产物，并保留前端程序化回退开关（在 GLB 缺失或解码失败时给出精确路径报错并可回退到基础几何），严禁把未过检或损坏的 GLB 静默上线。
```

---

## 二、材质与可拆解节点命名规范

1. **命名约定（与 `contracts/equipment-tree.json` 一致）**：
   - 单元根节点：`UNIT_<CODE>__<EquipmentId>`（例：`UNIT_R201__REACTOR_100L`）
   - 外壳后段固定壳：`SHELL_BACK_<CODE>`
   - 外壳前向 120° 可拆半壳：`SHELL_CUT120_<CODE>`
   - 夹套后段 / 前向 120° 可拆半壳：`JACKET_BACK_<CODE>` / `JACKET_CUT120_<CODE>`
   - 爆炸拆解上提组：`EXPLODE_TOP_<CODE>`（携带 `extras.explodeOffset = [0, 0.8, 0]`）
   - 旋转可动件：`MOV_<CODE>_<PART>`（例：`MOV_R201_CENTER_AGITATOR`、`MOV_R201_HOMOG_L`、`MOV_R201_HOMOG_R`）
   - 端口锚点空物体（Empty）：`PORT_<portId>`（坐标与局部 +Z 法向必须与 `contracts/ports.json` 严格一致）
2. **PBR 工业材质梯度（对标 D03）**：
   - 316L 拉丝不锈钢釜体：高金属度 `0.82~0.88`、粗糙度 `0.26~0.34`（配合 `RoomEnvironment` IBL 与程序化拉丝粗糙度贴图，避免纯色灰平）。
   - 铸铁/碳钢法兰与支座：金属度 `0.72`、粗糙度 `0.48~0.56`，与亮面不锈钢拉开质感层次。
   - 电机机身涂漆（常规灰蓝 / 高速剪切深蓝）：金属度 `0.15~0.25`、粗糙度 `0.38~0.44`。
   - 硼硅视窗玻璃：双面透明低粗糙度 `0.06`、独立深度排序层，不与外壳共用剖切材质。

---

## 三、可观测验收要求

1. **干净副本可重复构建**：在临时空目录使用实测基准命令重新执行构建：
   ```powershell
   $BLENDER = if ($env:BLENDER_BIN) { $env:BLENDER_BIN } else { "C:\Program Files\Blender Foundation\Blender 4.5\blender.exe" }
   & $BLENDER --background --python scripts/blender/build_pilot_plant.py
   ```
   验证退出码为 `0`、Blender 版本为 `4.5.10 LTS`、内置 Draco 压缩成功、`manifest.json` 与 `.blend`/`.glb` 均非空，二次运行生成的节点名集合、网格数量与包围盒完全一致。
2. **自动契约校验（`node scripts/verify_glb.mjs`）**：
   - 8 个 `UNIT_*` 根节点全部存在，且世界坐标与 R00 基准表误差 `< 0.005 m`；
   - `contracts/ports.json` 中全部端口空物体 `PORT_*` 存在，位置误差 `< 0.005 m`、法向点积 `> 0.999`；
   - `R-201`、`S-301`、`S-302` 的 `SHELL_CUT120_*`、`JACKET_CUT120_*`、`EXPLODE_TOP_R201` 及全部 `MOV_*` 节点独立存在且未被合并；
   - 无负缩放（scale 均为 `[1,1,1]`）、无缺失材质/贴图引用、GLB 文件体积控制在合理范围（目标 `< 15 MB`）。
3. **360° 运动学与视觉拆解核查**：
   - 在 Three.js 中将 `MOV_R201_CENTER_AGITATOR`、`MOV_R201_HOMOG_L/R` 连续旋转 360°，中轴桨与两侧定转子之间、叶轮与内釜壁及侧插探头之间零穿模；
   - 隐藏 `JACKET_CUT120_R201` 与 `SHELL_CUT120_R201` 后，内盘管、乳液与三电机内件边缘锐利无双层透明穿帮；触发 `EXPLODE_TOP_R201` 上提 `0.80 m` 后，顶盖法兰与三台电机同步抬升、接管过渡清晰无悬空残片。
4. **断网离线解码**：断开外网后加载本地 Draco GLB，浏览器控制台与 Network 面板零 404/CORS/解码报错。

---

## 四、工程代码定位

- `scripts/blender/build_pilot_plant.py`（新增）
- `scripts/verify_glb.mjs`（新增）
- `assets/source/reactor_pilot_100l.blend`（构建产物，可编辑源文件）
- `public/models/reactor_pilot_100l.glb` 与 `public/models/manifest.json`（构建产物）
- `public/draco/`（本地离线解码器）
- `src/scene/materials.ts`
- `src/scene/vessels.ts`（GLB 装配器与动态句柄绑定层）
- `src/scene/SceneManager.ts`
- `docs/prompts/contracts/equipment-tree.json`
- `docs/prompts/contracts/ports.json`
