import type { CameraPresetId } from './tags'

export type EquipmentUnitId =
  | 'CORE_DRUM_FILTER'
  | 'VACUUM_SEPARATION_UNIT'
  | 'PROCESS_PUMPS_UNIT'
  | 'AUXILIARY_MIXING_UNIT'

export type PartRole = 'core' | 'secondary' | 'auxiliary'

export interface EquipmentPartMeta {
  id: string
  name: string
  unit: EquipmentUnitId
  role: PartRole
  meshes: readonly string[]
  cameraPreset: CameraPresetId
  summary: string
  engineeringDetail: string
  cutawayTip: string
  barrierIds: readonly string[]
}

/**
 * Typed catalog of all 21 logical equipment parts aligned 1:1 with docs/contracts/equipment-tree.json.
 * Grouped into 12 hero core-drum parts, 3 vacuum-separation parts, 4 process pumps, and 2 simplified auxiliary parts.
 */
export const EQUIPMENT_PARTS: readonly EquipmentPartMeta[] = Object.freeze([
  // ==================== Core Drum Filter (12 Hero Parts) ====================
  {
    id: 'part-frame-base',
    name: '重型机架底座与轴承座',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_FRAME_BASE'],
    cameraPreset: 'drum-core',
    summary: '承托转鼓重型转子、U 型储液槽与前部刮刀导轨的刚性槽钢框架与左右调心轴承座。',
    engineeringDetail: '整体退火焊接底架配调平地脚与加强筋铸造轴承座（x = ±1.00 m, y = 1.65 m），配合重型调心滚子轴承保证满载径向跳动 <= 0.15 mm。',
    cutawayTip: '观察两侧铸造轴承座加强筋与主轴同轴支承刚度。',
    barrierIds: ['B-02'],
  },
  {
    id: 'part-trough',
    name: 'U 型储液槽与液位视窗',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_TROUGH_SHELL', 'DRUM_TROUGH_CUT_FRONT'],
    cameraPreset: 'trough-rake',
    summary: '容纳硅藻土预涂浆液或待滤原浆的圆底不锈钢液槽，使转鼓下半部保持 30%~40% 浸没过滤。',
    engineeringDetail: '内半径 R = 0.86 m、槽沿高 y = 1.52 m；底部最低点设 5-2 排污法兰消除死角积泥，前壁带长条形厚壁玻璃液位视窗。',
    cutawayTip: '切换工程半剖/全剖即可隐去前壁，直视半浸没转鼓与槽底液位波动。',
    barrierIds: ['B-03', 'B-06'],
  },
  {
    id: 'part-agitator-rake',
    name: '槽底弧形摆动搅拌耙',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_AGITATOR_RAKE'],
    cameraPreset: 'trough-rake',
    summary: '浸没在转鼓与 U 型槽底 70 mm 间隙内低速往复摆动，防止硅藻土与重质固相沉底板结。',
    engineeringDetail: '枢轴与转鼓主轴严格同心（y = 1.65 m），弧形耙梁半径 R = 0.825 m，在鼓壁与槽壁间隙内做 ±28° 无干涉摆动。',
    cutawayTip: '在“搅拌耙剖面”机位可清晰观察耙齿沿圆底往复防沉降摆动。',
    barrierIds: ['B-01', 'B-05'],
  },
  {
    id: 'part-drum-skeleton',
    name: '16 扇区转鼓骨架与内置集液管束',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_ROTOR_SKELETON'],
    cameraPreset: 'drum-cutaway',
    summary: '过滤机心脏结构：圆周均分 16 个独立真空滤室，每室底引出专属弯管汇聚至左端分配头。',
    engineeringDetail: '鼓长 L = 1.80 m、骨架外径 R = 0.715 m，含空心主轴、加强辐板、16 扇区支撑格网与 16 根弯曲不锈钢内部集液抽吸导管。',
    cutawayTip: '在“内部管束剖面”+深度全剖下，可一览 16 根弯曲不锈钢抽吸管如何汇入左端转盘。',
    barrierIds: ['B-01', 'B-02'],
  },
  {
    id: 'part-filter-cloth',
    name: '精密编织滤布与螺旋压紧环',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_FILTER_CLOTH_FULL', 'DRUM_FILTER_CLOTH_CUT'],
    cameraPreset: 'drum-cutaway',
    summary: '包裹在 16 扇区骨架外周的支撑滤布，充当 50 mm 硅藻土预涂层的承托基底。',
    engineeringDetail: '外半径 R = 0.720 m，通过轴向压条与不锈钢螺旋绕线紧固；剖切版切出 130° 缺口构成四层阶梯剖面最内支撑层。',
    cutawayTip: '对比 130° 滤布剖口与外侧 110° 预涂层、90° 滤饼剖口构成的同心阶梯。',
    barrierIds: ['B-02'],
  },
  {
    id: 'part-precoat-layer',
    name: '50 mm 硅藻土预涂层',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_PRECOAT_FULL', 'DRUM_PRECOAT_CUT'],
    cameraPreset: 'drum-cutaway',
    summary: '阶段 2A 真空吸附形成的 50 mm 厚暖金琥珀色硅藻土多孔滤层，作为可牺牲的微米滤芯。',
    engineeringDetail: '径向跨度 R = 0.720~0.770 m（满厚 50 mm），过滤期随刮刀消耗至 5 mm 底膜；换液窗口期全靠 6# 真空泵负压吸附防垮塌。',
    cutawayTip: '切换 2A 观察预涂层从 0 涨至 50 mm，或触发“真空掉压”观察防垮塌告警。',
    barrierIds: ['B-01', 'B-02'],
  },
  {
    id: 'part-filter-cake',
    name: '待滤原浆滤饼表层',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_CAKE_FULL', 'DRUM_CAKE_CUT'],
    cameraPreset: 'scraper-cut',
    summary: '阶段 3 正式过滤期间被截留在硅藻土最表层的梅绛紫色微细杂质滤饼，至刮刀口被实时剥离。',
    engineeringDetail: '径向跨度 R = 0.770~0.790 m，在刮刀前沿自然终止以呈现“削饼后露出新鲜琥珀硅藻土”的连续过滤机理。',
    cutawayTip: '在“微米刮刀口”视角可见梅绛紫滤饼被刮刀刃口实时剥离落料。',
    barrierIds: ['B-02', 'B-03'],
  },
  {
    id: 'part-valve-head',
    name: '旋转错气盘与真空分配阀头总成',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['VALVE_HEAD_ROTOR', 'VALVE_HEAD_WEARPLATE', 'VALVE_HEAD_STATOR', 'VALVE_HEAD_COVER'],
    cameraPreset: 'valve-head',
    summary: '转鼓左端精密真空分配核心：旋转 16 孔转盘贴合静止 4 分区青铜错气盘，实现自动分区抽真空。',
    engineeringDetail: '由 16 孔转盘、青铜 4 肾形腔道耐磨错气盘（过滤区/吸干区/保压区/隔断死区）、顶部出气固定阀座及 4 组压缩弹簧预紧端盖组成。',
    cutawayTip: '深度全剖会将弹簧端盖沿 -X 滑开，清晰呈现青铜错气盘 4 大扇形分配腔道。',
    barrierIds: ['B-01', 'B-04'],
  },
  {
    id: 'part-scraper',
    name: '微米级自动进给刮刀总成',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['SCRAPER_ASSEMBLY'],
    cameraPreset: 'scraper-cut',
    summary: '正对主视角的伺服滚珠丝杠微进给削饼机构，每转精确切削 10~120 μm 滤饼与表层硅藻土。',
    engineeringDetail: '双镀铬直线光轴导轨 + 中央无背隙滚珠丝杠 + 伺服步进电机 + 碳化钨斜刃刀片，余 5 mm 安全底膜自动硬限位退刀。',
    cutawayTip: '拖动右侧“刮刀进给速率”滑块可实时联动消耗速度与切削颗粒动画。',
    barrierIds: ['B-02'],
  },
  {
    id: 'part-screw-conveyor',
    name: '滤渣螺旋输送机总成',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['SCREW_CONVEYOR_SHELL', 'SCREW_CONVEYOR_CUT_COVER', 'SCREW_CONVEYOR_AUGER'],
    cameraPreset: 'scraper-cut',
    summary: '承接微米刮刀削下的滤饼与废硅藻土，由连续螺旋叶片轴输送至左端溜口外排。',
    engineeringDetail: '轴心位于 y = 1.02 m, z = +0.96 m，与储液槽外壁留 171 mm 净空，半剖态隐藏顶部护罩直视螺旋轴旋转。',
    cutawayTip: '工程半剖隐藏透明顶罩后可直接观测螺旋叶片轴随刮料同步转动。',
    barrierIds: ['B-02'],
  },
  {
    id: 'part-wash-header',
    name: '滤布高压冲洗喷淋集管',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['WASH_SPRAY_HEADER'],
    cameraPreset: 'drum-core',
    summary: '布置在转鼓后上方的不锈钢扇形喷淋清洗集管，用于批次结束排污后的滤布原位清洗（CIP）。',
    engineeringDetail: '轴线位于 y = 2.48 m, z = -0.58 m，配 6 只扇形不锈钢喷嘴，右端衔接 1-3 冲洗水支路。',
    cutawayTip: '位于转鼓后上方，可在爆炸拆解态下清晰查看 6 组扇形喷嘴布局。',
    barrierIds: ['B-06'],
  },
  {
    id: 'part-drive-motor',
    name: '主轴变频驱动与蜗轮减速机',
    unit: 'CORE_DRUM_FILTER',
    role: 'core',
    meshes: ['DRUM_DRIVE_MOTOR'],
    cameraPreset: 'drum-core',
    summary: '为大惯量转鼓提供 0.5~3.5 rpm 低速高扭矩平稳无级变频驱动。',
    engineeringDetail: '含散热翅片变频电机、重型蜗轮减速箱与联轴器护罩，安装于转鼓右端轴头（x = 1.04~1.48 m）。',
    cutawayTip: '调节右侧“转鼓转速 SI-01”可实时改变转鼓与 16 孔转盘旋转角速度。',
    barrierIds: ['B-02'],
  },

  // ==================== Vacuum Separation Unit (3 Parts) ====================
  {
    id: 'part-separator',
    name: '立式气液分离器与双层除雾器',
    unit: 'VACUUM_SEPARATION_UNIT',
    role: 'secondary',
    meshes: ['SEP_TANK_BODY', 'SEP_TANK_CUT_SHELL', 'SEP_INTERNALS'],
    cameraPreset: 'vacuum-sep',
    summary: '在 -62 kPa 强负压下将转鼓抽出的气液混流彻底分离：气体向上至 6# 泵，清液向下至 5# 泵。',
    engineeringDetail: '筒径 R = 0.34 m，内置切向进气导流筒、双层人字折流板与丝网除沫垫，防止液滴进入 6# 真空泵引发液击。',
    cutawayTip: '半剖隐藏前 120° 壳体后清晰可见内部除雾折流板与动态清液液面。',
    barrierIds: ['B-04'],
  },
  {
    id: 'part-vac-pump',
    name: '6# 水环真空泵与排气消音筒',
    unit: 'VACUUM_SEPARATION_UNIT',
    role: 'secondary',
    meshes: ['VAC_PUMP_BODY', 'VAC_PUMP_ROTOR', 'VAC_SILENCER'],
    cameraPreset: 'vacuum-sep',
    summary: '全系统负压心脏，从阶段 2A 至 4A 全程保压运行以稳住 50 mm 硅藻土预涂层不垮塌。',
    engineeringDetail: '前端透视端盖直视内部偏心多叶片转子（绕 Z 轴旋转），配立式百叶排气消音筒；4B 停机强制联锁严关 6-1 防倒灌。',
    cutawayTip: '在“气液分离”机位可透过前视窗观察偏心多叶片转子高速旋转。',
    barrierIds: ['B-01', 'B-04'],
  },
  {
    id: 'part-water-tank',
    name: '真空泵循环水罐',
    unit: 'VACUUM_SEPARATION_UNIT',
    role: 'secondary',
    meshes: ['WATER_TANK_SIMPLE'],
    cameraPreset: 'vacuum-sep',
    summary: '经 6-1 调节阀向 6# 水环真空泵连续供给冷却密封工作液，底部设 5-3 换水排污口。',
    engineeringDetail: '紧凑立式不锈钢罐（R = 0.25 m，椭圆封头 + 玻璃液位计），工业实际闭式系统配气水回流冷却。',
    cutawayTip: '观察右侧经 6-1 阀向 6# 真空泵供入蓝色水环密封工作液。',
    barrierIds: ['B-04'],
  },

  // ==================== Process Pumps (4 Parts) ====================
  {
    id: 'part-pump-4',
    name: '4# 待滤原浆潜污泵',
    unit: 'PROCESS_PUMPS_UNIT',
    role: 'secondary',
    meshes: ['PUMP_4_SLURRY'],
    cameraPreset: 'drum-core',
    summary: '从 3-A 抽取待滤原浆，经 4-1 调流截止阀与 c-1 自动阀送入转鼓储液槽。',
    engineeringDetail: '阶段 3 核心进料动力源，与 4-1 节流阀组成液位平衡调控回路。',
    cutawayTip: '调节 4-1 阀开度可直观看到原浆进料流速与槽液位 LI-01 联动变化。',
    barrierIds: ['B-03'],
  },
  {
    id: 'part-pump-5',
    name: '5# 低 NPSH 真空滤液泵',
    unit: 'PROCESS_PUMPS_UNIT',
    role: 'secondary',
    meshes: ['PUMP_5_FILTRATE'],
    cameraPreset: 'vacuum-sep',
    summary: '克服气液分离器强负压持续抽出清液：预涂期走 e-1 闭路回罐，过滤期走 e-2 送 6-A 成品口。',
    engineeringDetail: '针对高真空防汽蚀设计的低必需汽蚀余量特种离心泵，属原纸质图纸文字漏写但在工艺中全程联动的关键泵。',
    cutawayTip: '留意 2A/2B 走顶管回罐（蓝水）与 3/4A 外排 6-A（翠绿清液）的流向切换。',
    barrierIds: ['B-03', 'B-04'],
  },
  {
    id: 'part-pump-3',
    name: '3# 残液回流泵',
    unit: 'PROCESS_PUMPS_UNIT',
    role: 'secondary',
    meshes: ['PUMP_3_RETURN'],
    cameraPreset: 'drum-core',
    summary: '一泵两用残液回收泵：阶段 2B 经 a-2 回收硅藻土回助剂罐，阶段 4A 经 a-3 回收原浆至 2-A。',
    engineeringDetail: '进口接 a-1 自动阀，出口 a-2 与 a-3 强制 PLC 互斥联锁，严禁同时开启导致串料污染。',
    cutawayTip: '切换 2B 与 4A 对比 a-2/a-3 互斥支路的琥珀色与梅绛紫色流向。',
    barrierIds: ['B-01', 'B-05', 'B-06'],
  },
  {
    id: 'part-pump-2',
    name: '2# 硅藻土输送泵',
    unit: 'PROCESS_PUMPS_UNIT',
    role: 'secondary',
    meshes: ['PUMP_2_DIATOMITE'],
    cameraPreset: 'overview',
    summary: '阶段 2A 经 2-1 与 d-3 将硅藻土悬浮液送入转鼓储液槽挂层，附带 2-2 防沉降旁通回罐线。',
    engineeringDetail: '耐磨浆料泵，预涂达 50 mm 后立即停泵并锁定关闭 2-1 与 d-3（纠错 #1），杜绝后续原浆倒串。',
    cutawayTip: '仅在阶段 2A 活跃供浆，2B 起 d-3 严格锁定关闭。',
    barrierIds: ['B-01', 'B-05'],
  },

  // ==================== Simplified Auxiliary Mixing Unit (2 Parts) ====================
  {
    id: 'part-aux-mix-tank',
    name: '助剂搅拌罐（简略辅助）',
    unit: 'AUXILIARY_MIXING_UNIT',
    role: 'auxiliary',
    meshes: ['AUX_MIX_TANK_SIMPLE'],
    cameraPreset: 'overview',
    summary: '远右侧简略呈现的硅藻土配浆搅拌罐，完成阶段 1 清水混料与阶段 2 闭路循环接液。',
    engineeringDetail: '遵照主次分明原则采用简洁哑光不锈钢圆柱体与简化顶置搅拌架，支持在图层菜单中一键隐去聚焦核心主机。',
    cutawayTip: '可在底部图层菜单关闭“辅助混合单元”以专注检视转鼓主机。',
    barrierIds: ['B-05'],
  },
  {
    id: 'part-pump-1',
    name: '1# 清水泵（简略辅助）',
    unit: 'AUXILIARY_MIXING_UNIT',
    role: 'auxiliary',
    meshes: ['PUMP_1_WATER_SIMPLE'],
    cameraPreset: 'overview',
    summary: '远右侧简略呈现的供水泵，阶段 1 经 1-1/1-2 向助剂罐注水，清洗期经 1-3 向主机喷淋管供水。',
    engineeringDetail: '紧凑公用供水辅助单元，与助剂搅拌罐同属 auxiliary 辅助图层。',
    cutawayTip: '阶段 1 配料制浆时高亮显示蓝色清水注入流效。',
    barrierIds: ['B-06'],
  },
])

export const EQUIPMENT_PART_MAP: Readonly<Record<string, EquipmentPartMeta>> = Object.freeze(
  Object.fromEntries(EQUIPMENT_PARTS.map((p) => [p.id, p])),
)

export const CORE_DRUM_PARTS: readonly EquipmentPartMeta[] = Object.freeze(
  EQUIPMENT_PARTS.filter((p) => p.unit === 'CORE_DRUM_FILTER'),
)

export const VACUUM_UNIT_PARTS: readonly EquipmentPartMeta[] = Object.freeze(
  EQUIPMENT_PARTS.filter((p) => p.unit === 'VACUUM_SEPARATION_UNIT'),
)

export const PROCESS_PUMP_PARTS: readonly EquipmentPartMeta[] = Object.freeze(
  EQUIPMENT_PARTS.filter((p) => p.unit === 'PROCESS_PUMPS_UNIT'),
)

export const AUXILIARY_UNIT_PARTS: readonly EquipmentPartMeta[] = Object.freeze(
  EQUIPMENT_PARTS.filter((p) => p.unit === 'AUXILIARY_MIXING_UNIT'),
)
