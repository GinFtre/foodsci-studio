/**
 * Single Source of Truth (SSOT) for the 100 L Enzymatic Deacidification Pilot Plant.
 * Pure ESM (.mjs) so both TypeScript/Vite (src/core/*) and Node (mock-gateway/server.mjs)
 * import the exact same 36-parameter dictionary and evaluateInterlocks() logic with zero drift.
 */

export const INTERLOCK_THRESHOLDS = Object.freeze({
  DRY_RUN_LEVEL_LOW: 25,
  DRY_RUN_LEVEL_RESET: 30,
  OVERHEAT_TEMP: 78,
  PSV_OPEN_PRESSURE: 30,
  VACUUM_LOSS_PRESSURE: -30,
  ACID_SPEC_MAX: 2.0,
  MOISTURE_HIGH: 1.2,
})

export const FAULT_ENUM_MAP = Object.freeze({
  NONE: '正常工况',
  LOW_LEVEL_DRY_RUN: '低液位防干转',
  VACUUM_LOSS: '真空泄漏',
  JACKET_OVERHEAT: '夹套超温泄压',
  OFFSPEC_ACID: '成品酸价超标',
})

export const ENUM_PARAM_IDS = Object.freeze([
  'PSV-01',
  'SP_RECYCLE_ENZYME',
  'SP_OFFSPEC_RETURN',
])

const ENUM_PARAM_SET = new Set(ENUM_PARAM_IDS)

/**
 * Unified 36-parameter dictionary:
 * - 28 read-only P&ID instrument tags (DB1.DBD0 ~ DB1.DBD108 + DB1.DBX36.0)
 * - 8 writable PLC control setpoints (DB2.DBD0 ~ DB2.DBD20 + DB2.DBX24.0 / DB2.DBX24.1)
 *
 * Every entry enforces:
 *   allowed[0] <= normal[0] <= default <= normal[1] <= allowed[1]
 */
export const PARAM_SCHEMA_LIST = Object.freeze([
  // ==================== 28 Read-only P&ID Tags (DB1) ====================
  // Feed & Premix
  Object.freeze({
    id: 'LI-01',
    label: '原料油位',
    unit: '%',
    default: 76,
    normal: Object.freeze([30, 90]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'RAW_OIL_TANK',
    category: 'level',
    plcAddress: 'DB1.DBD0',
    min: 0,
    max: 100,
    lowAlarm: 15,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '待脱酸油脂储罐液位',
  }),
  Object.freeze({
    id: 'TI-01',
    label: '预混温度',
    unit: '°C',
    default: 45,
    normal: Object.freeze([35, 55]),
    allowed: Object.freeze([15, 75]),
    equipmentId: 'PREMIX_TANK',
    category: 'temperature',
    plcAddress: 'DB1.DBD4',
    min: 15,
    max: 75,
    highAlarm: 60,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '甘油-酶预混罐温控读数',
  }),
  Object.freeze({
    id: 'LI-02',
    label: '预混液位',
    unit: '%',
    default: 72,
    normal: Object.freeze([30, 90]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'PREMIX_TANK',
    category: 'level',
    plcAddress: 'DB1.DBD8',
    min: 0,
    max: 100,
    lowAlarm: 15,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '甘油-酶预混液位',
  }),

  // Vacuum dehydration
  Object.freeze({
    id: 'LI-04',
    label: '脱水捕集计量',
    unit: 'L',
    default: 3.2,
    normal: Object.freeze([0, 18]),
    allowed: Object.freeze([0, 25]),
    equipmentId: 'VACUUM_CONDENSER',
    category: 'level',
    plcAddress: 'DB1.DBD12',
    min: 0,
    max: 25,
    highAlarm: 20,
    writable: false,
    valueType: 'number',
    precision: 2,
    description: '冷凝捕集罐累计脱水量',
  }),
  Object.freeze({
    id: 'TI-02',
    label: '冷凝尾气温度',
    unit: '°C',
    default: 19.5,
    normal: Object.freeze([12, 30]),
    allowed: Object.freeze([5, 60]),
    equipmentId: 'VACUUM_CONDENSER',
    category: 'temperature',
    plcAddress: 'DB1.DBD16',
    min: 5,
    max: 60,
    highAlarm: 35,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '真空抽气尾气冷凝出口温度',
  }),
  Object.freeze({
    id: 'PIC-01',
    label: '真空度测控',
    unit: 'kPa',
    default: -84,
    normal: Object.freeze([-92, -65]),
    allowed: Object.freeze([-100, 60]),
    equipmentId: 'VACUUM_CONDENSER',
    category: 'pressure',
    plcAddress: 'DB1.DBD20',
    min: -100,
    max: 60,
    highAlarm: -30,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '抽真空脱水回路相对压力（负压）',
  }),

  // 100L Reactor (Three-motor)
  Object.freeze({
    id: 'SI-01',
    label: '均质电机转速',
    unit: 'rpm',
    default: 2200,
    normal: Object.freeze([1500, 2600]),
    allowed: Object.freeze([0, 3200]),
    equipmentId: 'REACTOR_100L',
    category: 'speed',
    plcAddress: 'DB1.DBD24',
    min: 0,
    max: 3200,
    writable: false,
    valueType: 'number',
    precision: 0,
    description: '两侧高速剪切均质电机转速（与 LI-03 防干转联锁）',
  }),
  Object.freeze({
    id: 'SI-01A',
    label: '中轴搅拌转速',
    unit: 'rpm',
    default: 140,
    normal: Object.freeze([80, 200]),
    allowed: Object.freeze([0, 320]),
    equipmentId: 'REACTOR_100L',
    category: 'speed',
    plcAddress: 'DB1.DBD28',
    min: 0,
    max: 320,
    writable: false,
    valueType: 'number',
    precision: 0,
    description: '中轴低速机械搅拌转速',
  }),
  Object.freeze({
    id: 'SI-01I',
    label: '三电机总电流',
    unit: 'A',
    default: 10.6,
    normal: Object.freeze([4, 16]),
    allowed: Object.freeze([0, 25]),
    equipmentId: 'REACTOR_100L',
    category: 'speed',
    plcAddress: 'DB1.DBD32',
    min: 0,
    max: 25,
    highAlarm: 18,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '三电机混合系统实时总电流',
  }),
  Object.freeze({
    id: 'PSV-01',
    label: '安全泄压/破空',
    unit: '',
    default: 0,
    normal: Object.freeze([0, 0]),
    allowed: Object.freeze([0, 1]),
    equipmentId: 'REACTOR_100L',
    category: 'safety',
    plcAddress: 'DB1.DBX36.0',
    min: 0,
    max: 1,
    highAlarm: 1,
    writable: false,
    valueType: 'enum',
    enumMap: Object.freeze({ 0: '正常闭合', 1: '超压泄压/破空动作' }),
    precision: 0,
    description: '0=正常闭合，1=超压泄压/破空动作（整数枚举）',
  }),
  Object.freeze({
    id: 'PI-01',
    label: '釜内压力/真空',
    unit: 'kPa',
    default: -82.5,
    normal: Object.freeze([-92, -60]),
    allowed: Object.freeze([-100, 120]),
    equipmentId: 'REACTOR_100L',
    category: 'pressure',
    plcAddress: 'DB1.DBD40',
    min: -100,
    max: 120,
    highAlarm: 30,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '100 L 反应釜气相压力',
  }),
  Object.freeze({
    id: 'TIC-01',
    label: '釜温/夹套温控',
    unit: '°C',
    default: 61.8,
    normal: Object.freeze([55, 68]),
    allowed: Object.freeze([20, 120]),
    equipmentId: 'REACTOR_100L',
    category: 'temperature',
    plcAddress: 'DB1.DBD44',
    min: 20,
    max: 120,
    highAlarm: 78,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '反应釜夹套加热与控温实测温度',
  }),
  Object.freeze({
    id: 'LI-03',
    label: '釜内液位',
    unit: '%',
    default: 66,
    normal: Object.freeze([45, 80]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'REACTOR_100L',
    category: 'level',
    plcAddress: 'DB1.DBD48',
    min: 0,
    max: 100,
    lowAlarm: 25,
    highAlarm: 88,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '反应釜液位，低于 25% 强制联锁停均质电机防干转',
  }),
  Object.freeze({
    id: 'AI-01',
    label: '在线酸价',
    unit: 'mgKOH/g',
    default: 0.86,
    normal: Object.freeze([0.3, 1.5]),
    allowed: Object.freeze([0, 25]),
    equipmentId: 'REACTOR_100L',
    category: 'analytical',
    plcAddress: 'DB1.DBD52',
    min: 0,
    max: 25,
    highAlarm: 2.0,
    writable: false,
    valueType: 'number',
    precision: 2,
    description: '在线酸价探头实时检测值（目标 <= 1.0）',
  }),
  Object.freeze({
    id: 'AI-02',
    label: '过氧化值 POV',
    unit: 'mmol/kg',
    default: 2.4,
    normal: Object.freeze([1.0, 5.0]),
    allowed: Object.freeze([0, 20]),
    equipmentId: 'REACTOR_100L',
    category: 'analytical',
    plcAddress: 'DB1.DBD56',
    min: 0,
    max: 20,
    highAlarm: 8.0,
    writable: false,
    valueType: 'number',
    precision: 2,
    description: '过氧化值在线检测，反映油脂氧化程度',
  }),
  Object.freeze({
    id: 'AI-03',
    label: 'pH 探头',
    unit: 'pH',
    default: 5.65,
    normal: Object.freeze([5.0, 6.5]),
    allowed: Object.freeze([3, 9]),
    equipmentId: 'REACTOR_100L',
    category: 'analytical',
    plcAddress: 'DB1.DBD60',
    min: 3,
    max: 9,
    writable: false,
    valueType: 'number',
    precision: 2,
    description: '反应体系表观 pH',
  }),
  Object.freeze({
    id: 'MI-01',
    label: '水分探头',
    unit: '%',
    default: 0.34,
    normal: Object.freeze([0.1, 0.8]),
    allowed: Object.freeze([0, 5]),
    equipmentId: 'REACTOR_100L',
    category: 'analytical',
    plcAddress: 'DB1.DBD64',
    min: 0,
    max: 5,
    highAlarm: 1.2,
    writable: false,
    valueType: 'number',
    precision: 2,
    description: '釜底出口水分含量',
  }),
  Object.freeze({
    id: 'VI-01',
    label: '粘度探头',
    unit: 'mPa·s',
    default: 54.2,
    normal: Object.freeze([40, 80]),
    allowed: Object.freeze([10, 200]),
    equipmentId: 'REACTOR_100L',
    category: 'analytical',
    plcAddress: 'DB1.DBD68',
    min: 10,
    max: 200,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '釜底反应液动态粘度',
  }),

  // Stage 1 Settler
  Object.freeze({
    id: 'TIC-02',
    label: '一级加热控温',
    unit: '°C',
    default: 58,
    normal: Object.freeze([52, 65]),
    allowed: Object.freeze([20, 85]),
    equipmentId: 'SETTLER_1',
    category: 'temperature',
    plcAddress: 'DB1.DBD72',
    min: 20,
    max: 85,
    highAlarm: 72,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '一级静置分层罐夹套伴热温度',
  }),
  Object.freeze({
    id: 'LI-05',
    label: '一级液位',
    unit: '%',
    default: 68,
    normal: Object.freeze([40, 85]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'SETTLER_1',
    category: 'level',
    plcAddress: 'DB1.DBD76',
    min: 0,
    max: 100,
    highAlarm: 90,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '一级静置罐总液位',
  }),
  Object.freeze({
    id: 'LG-01',
    label: '一级油相占比',
    unit: '%',
    default: 74,
    normal: Object.freeze([60, 85]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'SETTLER_1',
    category: 'analytical',
    plcAddress: 'DB1.DBD80',
    min: 0,
    max: 100,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '玻璃视窗观察到的上层油相界面比例',
  }),

  // Stage 2 Settler
  Object.freeze({
    id: 'TIC-03',
    label: '二级加热控温',
    unit: '°C',
    default: 56,
    normal: Object.freeze([50, 62]),
    allowed: Object.freeze([20, 85]),
    equipmentId: 'SETTLER_2',
    category: 'temperature',
    plcAddress: 'DB1.DBD84',
    min: 20,
    max: 85,
    highAlarm: 72,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '二级静置分层罐夹套伴热温度',
  }),
  Object.freeze({
    id: 'LI-06',
    label: '二级液位',
    unit: '%',
    default: 64,
    normal: Object.freeze([40, 85]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'SETTLER_2',
    category: 'level',
    plcAddress: 'DB1.DBD88',
    min: 0,
    max: 100,
    highAlarm: 90,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '二级静置罐总液位',
  }),
  Object.freeze({
    id: 'LG-02',
    label: '二级油相占比',
    unit: '%',
    default: 86,
    normal: Object.freeze([75, 95]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'SETTLER_2',
    category: 'analytical',
    plcAddress: 'DB1.DBD92',
    min: 0,
    max: 100,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '二级玻璃视窗分相界面比例',
  }),

  // Recovery & Finished
  Object.freeze({
    id: 'PI-02',
    label: '回收泵压',
    unit: 'kPa',
    default: 165,
    normal: Object.freeze([80, 260]),
    allowed: Object.freeze([0, 450]),
    equipmentId: 'RECOVERY_TANK',
    category: 'pressure',
    plcAddress: 'DB1.DBD96',
    min: 0,
    max: 450,
    highAlarm: 320,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '两级锥底甘油-酶汇合回收泵出口压力',
  }),
  Object.freeze({
    id: 'LI-07',
    label: '回收液位',
    unit: '%',
    default: 54,
    normal: Object.freeze([30, 80]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'RECOVERY_TANK',
    category: 'level',
    plcAddress: 'DB1.DBD100',
    min: 0,
    max: 100,
    highAlarm: 90,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '甘油-酶回收罐液位',
  }),
  Object.freeze({
    id: 'TI-03',
    label: '回收温度',
    unit: '°C',
    default: 48,
    normal: Object.freeze([40, 58]),
    allowed: Object.freeze([15, 75]),
    equipmentId: 'RECOVERY_TANK',
    category: 'temperature',
    plcAddress: 'DB1.DBD104',
    min: 15,
    max: 75,
    highAlarm: 65,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '甘油-酶回收罐温度',
  }),
  Object.freeze({
    id: 'LI-08',
    label: '成品液位',
    unit: '%',
    default: 52,
    normal: Object.freeze([25, 85]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'FINISHED_TANK',
    category: 'level',
    plcAddress: 'DB1.DBD108',
    min: 0,
    max: 100,
    highAlarm: 92,
    writable: false,
    valueType: 'number',
    precision: 1,
    description: '常温脱酸成品油罐液位',
  }),

  // ==================== 8 Writable Control Setpoints (DB2) ====================
  Object.freeze({
    id: 'SP_FEED_VALVE',
    label: '原料/预混进料阀',
    unit: '%',
    default: 55,
    normal: Object.freeze([30, 75]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'RAW_OIL_TANK',
    category: 'control',
    plcAddress: 'DB2.DBD0',
    min: 0,
    max: 100,
    step: 5,
    writable: true,
    valueType: 'number',
    precision: 0,
    description: '原料油与甘油-酶预混进料调节阀开度（PSV-01=1 时联锁强制归零）',
  }),
  Object.freeze({
    id: 'SP_AGITATOR_RPM',
    label: '中轴机械搅拌设定',
    unit: 'rpm',
    default: 140,
    normal: Object.freeze([80, 200]),
    allowed: Object.freeze([0, 300]),
    equipmentId: 'REACTOR_100L',
    category: 'control',
    plcAddress: 'DB2.DBD4',
    min: 0,
    max: 300,
    step: 10,
    writable: true,
    valueType: 'number',
    precision: 0,
    description: '反应釜中轴机械搅拌转速设定（对应读点 SI-01A）',
  }),
  Object.freeze({
    id: 'SP_HOMOGENIZER_RPM',
    label: '两侧高速均质设定',
    unit: 'rpm',
    default: 2200,
    normal: Object.freeze([1500, 2600]),
    allowed: Object.freeze([0, 3000]),
    equipmentId: 'REACTOR_100L',
    category: 'control',
    plcAddress: 'DB2.DBD8',
    min: 0,
    max: 3000,
    step: 100,
    writable: true,
    valueType: 'number',
    precision: 0,
    description: '两侧高速剪切均质电机设定转速（LI-03 < 25% 联锁停机，回升 >= 30% 解除）',
  }),
  Object.freeze({
    id: 'SP_REACTOR_TEMP',
    label: 'TIC-01 釜温设定',
    unit: '°C',
    default: 62,
    normal: Object.freeze([55, 68]),
    allowed: Object.freeze([35, 90]),
    equipmentId: 'REACTOR_100L',
    category: 'control',
    plcAddress: 'DB2.DBD12',
    min: 35,
    max: 90,
    step: 1,
    writable: true,
    valueType: 'number',
    precision: 1,
    description: '反应釜夹套温度设定（>= 78 °C 触发酶失活高危告警）',
  }),
  Object.freeze({
    id: 'SP_VACUUM_KPA',
    label: 'PIC-01 真空设定',
    unit: 'kPa',
    default: -84,
    normal: Object.freeze([-90, -70]),
    allowed: Object.freeze([-95, 0]),
    equipmentId: 'VACUUM_CONDENSER',
    category: 'control',
    plcAddress: 'DB2.DBD16',
    min: -95,
    max: 0,
    step: 2,
    writable: true,
    valueType: 'number',
    precision: 1,
    description: '真空系统压力设定（设定 < -40 且实测 > -30 kPa 触发真空不足告警）',
  }),
  Object.freeze({
    id: 'SP_DISCHARGE_VALVE',
    label: '反应釜出料阀',
    unit: '%',
    default: 50,
    normal: Object.freeze([25, 70]),
    allowed: Object.freeze([0, 100]),
    equipmentId: 'REACTOR_100L',
    category: 'control',
    plcAddress: 'DB2.DBD20',
    min: 0,
    max: 100,
    step: 5,
    writable: true,
    valueType: 'number',
    precision: 0,
    description: '反应釜底出料调节阀开度（联动 reactorOut 流量与液位平衡）',
  }),
  Object.freeze({
    id: 'SP_RECYCLE_ENZYME',
    label: '甘油-酶套用回流',
    unit: '枚举',
    default: 1,
    normal: Object.freeze([0, 1]),
    allowed: Object.freeze([0, 1]),
    equipmentId: 'RECOVERY_TANK',
    category: 'control',
    plcAddress: 'DB2.DBX24.0',
    min: 0,
    max: 1,
    step: 1,
    writable: true,
    valueType: 'enum',
    enumMap: Object.freeze({ 0: '关闭', 1: '开启' }),
    precision: 0,
    description: '0=关闭，1=开启甘油-酶循环套用回流（整数枚举，禁止插值）',
  }),
  Object.freeze({
    id: 'SP_OFFSPEC_RETURN',
    label: '不合格油回流切换',
    unit: '枚举',
    default: 0,
    normal: Object.freeze([0, 1]),
    allowed: Object.freeze([0, 1]),
    equipmentId: 'FINISHED_TANK',
    category: 'control',
    plcAddress: 'DB2.DBX24.1',
    min: 0,
    max: 1,
    step: 1,
    writable: true,
    valueType: 'enum',
    enumMap: Object.freeze({ 0: '自动判别', 1: '强制切回 S-301' }),
    precision: 0,
    description: '0=自动判别，1=强制切回一级静置罐 S-301（整数枚举，禁止插值）',
  }),
])

export const PARAM_SCHEMA_MAP = Object.freeze(
  Object.fromEntries(PARAM_SCHEMA_LIST.map((entry) => [entry.id, entry])),
)

export const READ_PARAM_LIST = Object.freeze(
  PARAM_SCHEMA_LIST.filter((entry) => !entry.writable),
)

export const CONTROL_PARAM_LIST = Object.freeze(
  PARAM_SCHEMA_LIST.filter((entry) => entry.writable),
)

/** Returns true if the parameter is a discrete integer enum (interpolation strictly forbidden). */
export function isEnumParam(id) {
  return ENUM_PARAM_SET.has(id) || PARAM_SCHEMA_MAP[id]?.valueType === 'enum'
}

/**
 * Strict binary integer enum decoder (0 | 1).
 * Never uses loose floating-point > 0.5 comparisons.
 */
export function toBinaryEnum(value) {
  if (value === 1 || value === true) return 1
  if (value === 0 || value === false) return 0
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '1') return 1
    if (trimmed === '0') return 0
  }
  return 0
}

/** Clamp and normalize any parameter value against its hard allowed bounds / integer enum domain. */
export function clampParamValue(id, value) {
  const entry = PARAM_SCHEMA_MAP[id]
  if (!entry) {
    return Number.isFinite(Number(value)) ? Number(value) : 0
  }
  if (entry.valueType === 'enum') {
    return toBinaryEnum(value)
  }
  const num = Number(value)
  if (!Number.isFinite(num)) return entry.default
  return Math.max(entry.allowed[0], Math.min(entry.allowed[1], num))
}

/** Create default 8 control setpoints derived directly from the unified parameter dictionary. */
export function createDefaultControls() {
  return {
    SP_FEED_VALVE: PARAM_SCHEMA_MAP.SP_FEED_VALVE.default,
    SP_AGITATOR_RPM: PARAM_SCHEMA_MAP.SP_AGITATOR_RPM.default,
    SP_HOMOGENIZER_RPM: PARAM_SCHEMA_MAP.SP_HOMOGENIZER_RPM.default,
    SP_REACTOR_TEMP: PARAM_SCHEMA_MAP.SP_REACTOR_TEMP.default,
    SP_VACUUM_KPA: PARAM_SCHEMA_MAP.SP_VACUUM_KPA.default,
    SP_DISCHARGE_VALVE: PARAM_SCHEMA_MAP.SP_DISCHARGE_VALVE.default,
    SP_RECYCLE_ENZYME: toBinaryEnum(PARAM_SCHEMA_MAP.SP_RECYCLE_ENZYME.default),
    SP_OFFSPEC_RETURN: toBinaryEnum(PARAM_SCHEMA_MAP.SP_OFFSPEC_RETURN.default),
  }
}

/** Create default 28 P&ID tag readings derived directly from the unified parameter dictionary. */
export function createDefaultTags() {
  const tags = {}
  for (const entry of READ_PARAM_LIST) {
    tags[entry.id] = entry.valueType === 'enum' ? toBinaryEnum(entry.default) : entry.default
  }
  return tags
}

/**
 * Validate a control setpoint draft value against allowed (hard clamp) and normal (operating warning) ranges.
 */
export function validateControlValue(id, rawValue, contextControls) {
  const entry = PARAM_SCHEMA_MAP[id]
  if (!entry || !entry.writable) {
    return {
      ok: false,
      level: 'allowed_error',
      clampedValue: 0,
      message: `未知控制位号: ${id}`,
      risks: [],
    }
  }

  const num = Number(rawValue)
  if (!Number.isFinite(num)) {
    return {
      ok: false,
      level: 'allowed_error',
      clampedValue: entry.default,
      message: `${entry.label} 输入值无效`,
      risks: [],
    }
  }

  if (entry.valueType === 'enum') {
    if (!Number.isInteger(num) || !(num in (entry.enumMap ?? {}))) {
      return {
        ok: false,
        level: 'allowed_error',
        clampedValue: toBinaryEnum(entry.default),
        message: `${entry.label} 必须为整数枚举编码（0 或 1），禁止小数插值`,
        risks: [],
      }
    }
    const enumVal = toBinaryEnum(num)
    const risks = []
    if (id === 'SP_OFFSPEC_RETURN' && enumVal === 1) {
      risks.push('强制切回 S-301 不合格油回流，成品罐灌装将暂停')
    }
    if (id === 'SP_RECYCLE_ENZYME' && enumVal === 0) {
      risks.push('关闭甘油-酶套用回流可能降低釜内液位补给速率')
    }
    return {
      ok: true,
      level: 'ok',
      clampedValue: enumVal,
      risks,
    }
  }

  const [allowMin, allowMax] = entry.allowed
  const [normMin, normMax] = entry.normal
  const clampedValue = Math.max(allowMin, Math.min(allowMax, num))

  if (num < allowMin || num > allowMax) {
    return {
      ok: false,
      level: 'allowed_error',
      clampedValue,
      message: `${entry.label} 超出安全硬边界 [${allowMin}, ${allowMax}] ${entry.unit}`,
      risks: [`超限值将被安全拦截，允许边界为 ${allowMin} ~ ${allowMax} ${entry.unit}`],
    }
  }

  const risks = []
  if (id === 'SP_REACTOR_TEMP' && num >= INTERLOCK_THRESHOLDS.OVERHEAT_TEMP) {
    risks.push(`釜温设定 >= ${INTERLOCK_THRESHOLDS.OVERHEAT_TEMP} °C，存在脂肪酶热失活与高危告警风险`)
  }
  if (id === 'SP_VACUUM_KPA' && num > INTERLOCK_THRESHOLDS.VACUUM_LOSS_PRESSURE) {
    risks.push(`真空度弱于 ${INTERLOCK_THRESHOLDS.VACUUM_LOSS_PRESSURE} kPa，脱水与脱酸效率将明显下降`)
  }
  if (id === 'SP_HOMOGENIZER_RPM' && num < 1000) {
    risks.push('低剪切均质转速会导致传质不足，在线酸价 AI-01 存在超标风险')
  }
  if (contextControls) {
    const feed = id === 'SP_FEED_VALVE' ? num : contextControls.SP_FEED_VALVE
    const discharge = id === 'SP_DISCHARGE_VALVE' ? num : contextControls.SP_DISCHARGE_VALVE
    if (feed <= 15 && discharge >= 65) {
      risks.push('进料开度过小且出料开度较大，存在 LI-03 低液位防干转联锁风险')
    }
  }

  if (num < normMin || num > normMax) {
    return {
      ok: true,
      level: 'normal_warning',
      clampedValue,
      message: `${entry.label} 超出常用运行区间 [${normMin}, ${normMax}] ${entry.unit}`,
      risks,
    }
  }

  return {
    ok: true,
    level: 'ok',
    clampedValue,
    risks,
  }
}

/**
 * Shared interlock evaluation kernel used identically by both LocalSimulator and mock-gateway/server.mjs.
 * - Dry-run hysteresis latch: trips at LI-03 < 25%, resets only when LI-03 >= 30%.
 * - PSV-01 relief: PI-01 >= 30 kPa cuts effective feed valve to 0.
 * - All 6 structured alarm rules: ALM-DRY-RUN, ALM-PSV-01, ALM-TIC-01, ALM-PIC-01, ALM-MI-01, ALM-AI-01.
 * - Strictly checks integer enum encodings (=== 1), never floating-point > 0.5.
 */
export function evaluateInterlocks(tags, controls, prevDryRunTripped, now = Date.now()) {
  const alarms = []

  const li03 = Number(tags['LI-03'] ?? 0)
  const tic01 = Number(tags['TIC-01'] ?? 0)
  const pi01 = Number(tags['PI-01'] ?? 0)
  const pic01 = Number(tags['PIC-01'] ?? 0)
  const ai01 = Number(tags['AI-01'] ?? 0)
  const mi01 = Number(tags['MI-01'] ?? 0)

  const spRecycleEnzyme = toBinaryEnum(controls.SP_RECYCLE_ENZYME)
  const spOffspecReturn = toBinaryEnum(controls.SP_OFFSPEC_RETURN)

  // Hysteresis latch for LI-03 dry-run protection of dual high-shear homogenizers
  const dryRunTripped = prevDryRunTripped
    ? li03 < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_RESET
    : li03 < INTERLOCK_THRESHOLDS.DRY_RUN_LEVEL_LOW

  let effectiveHomogenizerRpm = clampParamValue('SP_HOMOGENIZER_RPM', controls.SP_HOMOGENIZER_RPM)
  let effectiveFeedValve = clampParamValue('SP_FEED_VALVE', controls.SP_FEED_VALVE)

  if (dryRunTripped) {
    effectiveHomogenizerRpm = 0
    alarms.push({
      id: 'ALM-DRY-RUN',
      tagId: 'LI-03',
      equipmentId: 'REACTOR_100L',
      severity: 'critical',
      message: `LI-03 低液位 (${li03.toFixed(1)}%) 触发防干转联锁，两侧均质电机已强制停机`,
      timestamp: now,
    })
  }

  const psvRelieving = pi01 >= INTERLOCK_THRESHOLDS.PSV_OPEN_PRESSURE
  if (psvRelieving) {
    effectiveFeedValve = 0
    alarms.push({
      id: 'ALM-PSV-01',
      tagId: 'PSV-01',
      equipmentId: 'REACTOR_100L',
      severity: 'critical',
      message: `釜内超压 (${pi01.toFixed(1)} kPa)，PSV-01 安全泄压阀动作，进料已切断`,
      timestamp: now,
    })
  }

  if (tic01 >= INTERLOCK_THRESHOLDS.OVERHEAT_TEMP) {
    alarms.push({
      id: 'ALM-TIC-01',
      tagId: 'TIC-01',
      equipmentId: 'REACTOR_100L',
      severity: 'critical',
      message: `TIC-01 釜温过高 (${tic01.toFixed(1)} °C)，存在酶失活风险`,
      timestamp: now,
    })
  }

  if (controls.SP_VACUUM_KPA < -40 && pic01 > INTERLOCK_THRESHOLDS.VACUUM_LOSS_PRESSURE) {
    alarms.push({
      id: 'ALM-PIC-01',
      tagId: 'PIC-01',
      equipmentId: 'VACUUM_CONDENSER',
      severity: 'warning',
      message: `PIC-01 真空度不足 (${pic01.toFixed(1)} kPa)，抽真空脱水效率下降`,
      timestamp: now,
    })
  }

  if (mi01 >= INTERLOCK_THRESHOLDS.MOISTURE_HIGH) {
    alarms.push({
      id: 'ALM-MI-01',
      tagId: 'MI-01',
      equipmentId: 'REACTOR_100L',
      severity: 'warning',
      message: `MI-01 釜底水分偏高 (${mi01.toFixed(2)}%)，请检查真空冷凝系统`,
      timestamp: now,
    })
  }

  const offspecDiverted = spOffspecReturn === 1 || ai01 > INTERLOCK_THRESHOLDS.ACID_SPEC_MAX
  if (ai01 > INTERLOCK_THRESHOLDS.ACID_SPEC_MAX) {
    alarms.push({
      id: 'ALM-AI-01',
      tagId: 'AI-01',
      equipmentId: 'FINISHED_TANK',
      severity: 'warning',
      message: `AI-01 酸价超标 (${ai01.toFixed(2)} mgKOH/g)，不合格油回流管路已切回一级静置罐`,
      timestamp: now,
    })
  }

  const effectiveControls = {
    SP_FEED_VALVE: effectiveFeedValve,
    SP_AGITATOR_RPM: clampParamValue('SP_AGITATOR_RPM', controls.SP_AGITATOR_RPM),
    SP_HOMOGENIZER_RPM: effectiveHomogenizerRpm,
    SP_REACTOR_TEMP: clampParamValue('SP_REACTOR_TEMP', controls.SP_REACTOR_TEMP),
    SP_VACUUM_KPA: clampParamValue('SP_VACUUM_KPA', controls.SP_VACUUM_KPA),
    SP_DISCHARGE_VALVE: clampParamValue('SP_DISCHARGE_VALVE', controls.SP_DISCHARGE_VALVE),
    SP_RECYCLE_ENZYME: spRecycleEnzyme,
    SP_OFFSPEC_RETURN: offspecDiverted ? 1 : 0,
  }

  return {
    dryRunTripped,
    psvRelieving,
    offspecDiverted,
    effectiveHomogenizerRpm,
    effectiveFeedValve,
    effectiveControls,
    alarms,
  }
}
