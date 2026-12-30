<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Sliders,
} from 'lucide-vue-next'
import {
  PUMP_DEFINITIONS,
  TAG_MAP,
  VALVE_DEFINITIONS,
  type TelemetryTagId,
} from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

echarts.use([LineChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])

const store = usePlantStore()
const chartRef = ref<HTMLElement | null>(null)

let chartInstance: echarts.ECharts | null = null
let resizeObserver: ResizeObserver | null = null

const CORE_METRICS: readonly TelemetryTagId[] = [
  'PI-01',
  'TI-PRECOAT',
  'FI-SCRAPER',
  'LI-01',
  'FI-01',
  'PDI-01',
]

function getMetricStatus(tag: TelemetryTagId, value: number): 'ok' | 'warn' | 'danger' {
  const def = TAG_MAP[tag]
  if (tag === 'PI-01') {
    if (store.vacuumDropFault) return 'danger'
    if (store.currentStageSpec.vacuumActive && def.alarmHigh !== undefined && value > def.alarmHigh) {
      return 'danger'
    }
    return 'ok'
  }
  if (tag === 'TI-PRECOAT') {
    if (store.stageId === 'stage-3' && def.alarmLow !== undefined && value <= def.alarmLow) {
      return 'warn'
    }
    return 'ok'
  }
  if (def.alarmHigh !== undefined && value >= def.alarmHigh) return 'warn'
  if (tag === 'LI-01' && store.stageId === 'stage-3' && def.alarmLow !== undefined && value <= def.alarmLow) {
    return 'warn'
  }
  return 'ok'
}

const metricCards = computed(() =>
  CORE_METRICS.map((tag) => {
    const def = TAG_MAP[tag]
    const raw = store.telemetry.tags[tag]
    const value = Number.isFinite(raw) ? raw : def.defaultValue
    return {
      tag,
      shortName: def.shortName,
      unit: def.unit,
      partId: def.partId,
      formatted: value.toFixed(def.precision),
      status: getMetricStatus(tag, value),
      plcAddress: def.plcAddress,
    }
  }),
)

const openValvesList = computed(() =>
  VALVE_DEFINITIONS.filter((v) => store.telemetry.valves[v.id] !== 'closed').map((v) => ({
    id: v.id,
    code: v.code,
    state: store.telemetry.valves[v.id],
    opening: store.telemetry.valveOpenings[v.id],
  })),
)

function onV41Input(e: Event): void {
  store.setSetpoint('SP-V41', Number((e.target as HTMLInputElement).value))
}

function onScraperInput(e: Event): void {
  store.setSetpoint('FI-SCRAPER', Number((e.target as HTMLInputElement).value))
}

function onRpmInput(e: Event): void {
  store.setSetpoint('SI-01', Number((e.target as HTMLInputElement).value))
}

function buildChartOption(): echarts.EChartsCoreOption {
  const isDark = store.themeMode === 'dark'
  const textColor = isDark ? '#94a3b8' : '#64748b'
  const splitLineColor = isDark ? '#243044' : '#e2e8f0'
  const tooltipBg = isDark ? '#111827' : '#ffffff'
  const tooltipBorder = isDark ? '#33435c' : '#cbd5e1'
  const tooltipText = isDark ? '#f1f5f9' : '#0f172a'

  const pts = store.history
  const times = pts.map((p) => p.timeLabel)
  const vacData = pts.map((p) => Number(p.vacuumKpa.toFixed(1)))
  const precoatData = pts.map((p) => Number(p.precoatMm.toFixed(1)))
  const fluxScaled = pts.map((p) => Number((p.filtrateFluxLh / 30).toFixed(1)))

  return {
    animation: false,
    grid: { top: 26, right: 32, bottom: 20, left: 34 },
    tooltip: {
      trigger: 'axis',
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      borderWidth: 1,
      textStyle: { color: tooltipText, fontSize: 11 },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : []
        if (!list.length) return ''
        const header = (list[0] as { axisValueLabel?: string }).axisValueLabel ?? ''
        const lines = list.map((item) => {
          const p = item as { seriesName: string; value: number; color: string }
          const dot = `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${p.color};margin-right:5px;vertical-align:middle"></span>`
          if (p.seriesName === '通量') {
            return `${dot}清液通量: ${Math.round(p.value * 30)} L/h`
          }
          const unit = p.seriesName === '真空度' ? 'kPa' : 'mm'
          return `${dot}${p.seriesName}: ${p.value} ${unit}`
        })
        return `${header}<br/>${lines.join('<br/>')}`
      },
    },
    legend: {
      top: 0,
      left: 0,
      itemWidth: 10,
      itemHeight: 4,
      textStyle: { color: textColor, fontSize: 10 },
      data: ['真空度', '预涂层', '通量'],
    },
    xAxis: {
      type: 'category',
      data: times,
      boundaryGap: false,
      axisLine: { lineStyle: { color: splitLineColor } },
      axisTick: { show: false },
      axisLabel: { color: textColor, fontSize: 9.5, interval: 'auto' },
    },
    yAxis: [
      {
        type: 'value',
        min: -80,
        max: 0,
        splitNumber: 4,
        axisLabel: { color: textColor, fontSize: 9.5 },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
      },
      {
        type: 'value',
        min: 0,
        max: 60,
        splitNumber: 4,
        axisLabel: { color: textColor, fontSize: 9.5 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '真空度',
        type: 'line',
        yAxisIndex: 0,
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 1.8, color: '#2B82B8' },
        itemStyle: { color: '#2B82B8' },
        data: vacData,
      },
      {
        name: '预涂层',
        type: 'line',
        yAxisIndex: 1,
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 1.8, color: '#B97822' },
        itemStyle: { color: '#B97822' },
        data: precoatData,
      },
      {
        name: '通量',
        type: 'line',
        yAxisIndex: 1,
        showSymbol: false,
        smooth: true,
        lineStyle: { width: 1.4, type: 'dashed', color: '#1B8A6B' },
        itemStyle: { color: '#1B8A6B' },
        data: fluxScaled,
      },
    ],
  }
}

function initChart(): void {
  if (!chartRef.value) return
  if (chartInstance) {
    chartInstance.dispose()
  }
  chartInstance = echarts.init(chartRef.value, undefined, { renderer: 'canvas' })
  chartInstance.setOption(buildChartOption())

  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(() => {
    chartInstance?.resize()
  })
  resizeObserver.observe(chartRef.value)
}

function updateChart(): void {
  if (!chartInstance) return
  chartInstance.setOption(buildChartOption(), false)
}

onMounted(() => {
  if (store.rightPanelOpen) {
    initChart()
  }
})

watch(
  () => store.rightPanelOpen,
  (open) => {
    if (open) {
      window.setTimeout(() => initChart(), 60)
    } else {
      resizeObserver?.disconnect()
      chartInstance?.dispose()
      chartInstance = null
    }
  },
)

watch(
  () => [store.history.length, store.telemetry.simTimeSec, store.themeMode],
  () => {
    updateChart()
  },
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  chartInstance?.dispose()
  chartInstance = null
})
</script>

<template>
  <Transition name="slide-right">
    <aside
      v-if="store.rightPanelOpen"
      class="drawer-right studio-surface"
      aria-label="实时工艺遥测与调控面板"
    >
      <!-- Header -->
      <div class="drawer-head">
        <div class="drawer-head__title">
          <Gauge :size="14" class="head-icon" />
          <span>工艺监测与交互调控</span>
        </div>
        <button
          type="button"
          class="studio-btn studio-btn--icon"
          title="收起右侧面板"
          aria-label="收起右侧面板"
          @click="store.setRightPanelOpen(false)"
        >
          <ChevronRight :size="15" />
        </button>
      </div>

      <div class="drawer-body studio-scroll">
        <!-- 1. 6 Core Digital Telemetry Cards -->
        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">核心工艺测点</span>
            <span class="section-sub tabular-nums">
              T+{{ Math.floor(store.telemetry.simTimeSec) }}s
            </span>
          </div>

          <div class="kpi-grid">
            <button
              v-for="m in metricCards"
              :key="m.tag"
              type="button"
              class="kpi-card touch-target"
              :class="`kpi-card--${m.status}`"
              :title="`${m.tag} (${m.plcAddress}) — 点击聚焦对应 3D 部件`"
              @click="store.selectPart(m.partId, { focusCamera: true })"
            >
              <div class="kpi-top">
                <span class="kpi-tag tabular-nums">{{ m.tag }}</span>
                <span class="kpi-dot" />
              </div>
              <div class="kpi-val-row">
                <span class="kpi-val tabular-nums">{{ m.formatted }}</span>
                <span class="kpi-unit">{{ m.unit }}</span>
              </div>
              <span class="kpi-name">{{ m.shortName }}</span>
            </button>
          </div>
        </section>

        <!-- 2. Interactive Setpoint Controls & Fault Drill -->
        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">
              <Sliders :size="12" />
              交互工艺调控
            </span>
          </div>

          <div class="control-list">
            <label class="slider-row">
              <div class="slider-meta">
                <span>4-1 截止阀开度（稳液位）</span>
                <span class="slider-val tabular-nums">{{ Math.round(store.telemetry.setpoints['SP-V41']) }}%</span>
              </div>
              <input
                type="range"
                class="studio-range"
                min="0"
                max="100"
                step="1"
                :value="Math.round(store.telemetry.setpoints['SP-V41'])"
                aria-label="4-1 截止阀开度"
                @input="onV41Input"
              />
            </label>

            <label class="slider-row">
              <div class="slider-meta">
                <span>刮刀微进给速率</span>
                <span class="slider-val tabular-nums">{{ Math.round(store.telemetry.setpoints['FI-SCRAPER']) }} μm/rev</span>
              </div>
              <input
                type="range"
                class="studio-range"
                min="10"
                max="120"
                step="1"
                :value="Math.round(store.telemetry.setpoints['FI-SCRAPER'])"
                aria-label="刮刀微进给速率"
                @input="onScraperInput"
              />
            </label>

            <label class="slider-row">
              <div class="slider-meta">
                <span>主轴转鼓转速</span>
                <span class="slider-val tabular-nums">{{ store.telemetry.setpoints['SI-01'].toFixed(1) }} rpm</span>
              </div>
              <input
                type="range"
                class="studio-range"
                min="0.5"
                max="3.5"
                step="0.1"
                :value="store.telemetry.setpoints['SI-01']"
                aria-label="主轴转鼓转速"
                @input="onRpmInput"
              />
            </label>

            <button
              type="button"
              class="studio-btn fault-btn"
              :class="store.vacuumDropFault ? 'studio-btn--danger-solid' : 'studio-btn--danger'"
              @click="store.toggleVacuumDropFault()"
            >
              <AlertTriangle :size="14" />
              <span>{{ store.vacuumDropFault ? '恢复真空（解除掉压演练）' : '模拟真空掉压故障' }}</span>
            </button>
          </div>
        </section>

        <!-- 3. ECharts Real-Time Dual Trend -->
        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">
              <Activity :size="12" />
              真空度 / 预涂层与通量趋势
            </span>
          </div>
          <div ref="chartRef" class="trend-chart" aria-label="实时双轴工艺趋势图" />
        </section>

        <!-- 4. Active Alarms & Pump/Valve Strip -->
        <section class="panel-section">
          <div class="section-head">
            <span class="section-title">活动报警与泵阀状态</span>
            <span v-if="store.activeAlarms.length > 0" class="alarm-count tabular-nums">
              {{ store.activeAlarms.length }} 活动
            </span>
          </div>

          <!-- Alarms -->
          <div v-if="store.activeAlarms.length > 0" class="alarm-list">
            <div
              v-for="alarm in store.activeAlarms"
              :key="alarm.id"
              class="alarm-item"
              :class="`alarm-item--${alarm.severity}`"
            >
              <div class="alarm-item__main">
                <span class="alarm-item__tag tabular-nums">{{ alarm.tag }}</span>
                <span class="alarm-item__msg">{{ alarm.message }}</span>
              </div>
              <button
                v-if="!alarm.acked"
                type="button"
                class="alarm-ack-btn"
                title="确认报警"
                @click="store.acknowledgeAlarm(alarm.ruleId)"
              >
                <Check :size="11" />
                <span>确认</span>
              </button>
              <span v-else class="alarm-acked-label">已确认</span>
            </div>
          </div>
          <div v-else class="alarm-ok-bar">
            <CheckCircle2 :size="13" />
            <span>联锁正常 · 5 处纠错防串料规则受控</span>
          </div>

          <!-- Running Pumps Strip -->
          <div class="io-strip">
            <span class="io-label">泵组</span>
            <div class="io-chips">
              <span
                v-for="pump in PUMP_DEFINITIONS"
                :key="pump.id"
                class="io-chip tabular-nums"
                :class="{ 'is-on': store.telemetry.pumps[pump.id] }"
                :title="`${pump.name}：${pump.role}`"
              >
                {{ pump.code }}
              </span>
            </div>
          </div>

          <!-- Open Valves Strip -->
          <div class="io-strip">
            <span class="io-label">开阀</span>
            <div class="io-chips">
              <span
                v-for="v in openValvesList"
                :key="v.id"
                class="io-chip io-chip--valve tabular-nums"
                :class="{ 'is-throttled': v.state === 'throttled' }"
              >
                {{ v.code }}<template v-if="v.state === 'throttled'"> · {{ Math.round(v.opening) }}%</template>
              </span>
              <span v-if="openValvesList.length === 0" class="io-empty">全闭</span>
            </div>
          </div>
        </section>
      </div>
    </aside>
  </Transition>

  <!-- Re-open floating tab when collapsed -->
  <button
    v-if="!store.rightPanelOpen"
    type="button"
    class="reopen-tab reopen-tab--right studio-surface touch-target"
    title="展开实时监测与调控面板"
    @click="store.setRightPanelOpen(true)"
  >
    <span>监测</span>
    <ChevronLeft :size="15" />
  </button>
</template>

<style scoped>
.drawer-right {
  position: fixed;
  top: calc(var(--topbar-height) + 12px);
  right: 12px;
  bottom: 14px;
  width: var(--drawer-width);
  z-index: 20;
  border-radius: var(--radius-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 10px 9px 12px;
  border-bottom: 1px solid var(--border-hairline);
  flex-shrink: 0;
}

.drawer-head__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text-primary);
}

.head-icon {
  color: var(--accent-primary);
}

.drawer-body {
  flex: 1;
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.panel-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-secondary);
}

.section-sub {
  font-size: 10.5px;
  color: var(--text-muted);
}

/* 2x3 KPI Cards */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
}

.kpi-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 7px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  text-align: left;
  cursor: pointer;
  transition:
    transform 140ms var(--ease-studio),
    border-color 150ms ease,
    background-color 150ms ease;
}

.kpi-card:hover {
  border-color: var(--accent-primary);
  background-color: var(--bg-panel);
}

.kpi-card:active {
  transform: scale(0.98);
}

.kpi-card--warn {
  border-color: var(--accent-warn-border);
  background-color: var(--accent-warn-soft);
}

.kpi-card--danger {
  border-color: var(--accent-danger);
  background-color: var(--accent-danger-soft);
}

.kpi-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.kpi-tag {
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
}

.kpi-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--accent-ok);
}

.kpi-card--warn .kpi-dot {
  background-color: var(--accent-warn);
}

.kpi-card--danger .kpi-dot {
  background-color: var(--accent-danger);
}

.kpi-val-row {
  display: flex;
  align-items: baseline;
  gap: 3px;
}

.kpi-val {
  font-size: 14.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-primary);
}

.kpi-card--danger .kpi-val {
  color: var(--accent-danger);
}

.kpi-unit {
  font-size: 10px;
  color: var(--text-muted);
}

.kpi-name {
  font-size: 10.5px;
  color: var(--text-secondary);
}

/* Controls */
.control-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 9px 10px;
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  border: 1px solid var(--border-hairline);
}

.slider-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.slider-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-secondary);
}

.slider-val {
  font-weight: 700;
  color: var(--accent-primary);
}

.fault-btn {
  width: 100%;
  margin-top: 2px;
  min-height: 34px;
  font-weight: 600;
}

/* ECharts Container */
.trend-chart {
  width: 100%;
  height: 146px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-hairline);
  background-color: var(--bg-panel-subtle);
  padding: 4px 4px 2px;
}

/* Alarms & IO */
.alarm-count {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--accent-danger);
}

.alarm-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.alarm-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  font-size: 11px;
}

.alarm-item--critical {
  background-color: var(--accent-danger-soft);
  border-color: var(--accent-danger-border);
  color: var(--accent-danger);
}

.alarm-item--warning {
  background-color: var(--accent-warn-soft);
  border-color: var(--accent-warn-border);
  color: var(--accent-warn);
}

.alarm-item__main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.alarm-item__tag {
  font-size: 10px;
  font-weight: 700;
}

.alarm-item__msg {
  font-size: 11px;
  line-height: 1.35;
}

.alarm-ack-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid currentColor;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.alarm-acked-label {
  font-size: 10px;
  opacity: 0.72;
  flex-shrink: 0;
}

.alarm-ok-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--accent-ok-soft);
  border: 1px solid var(--accent-ok-border);
  color: var(--accent-ok);
  font-size: 11px;
  font-weight: 550;
}

.io-strip {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-panel-subtle);
  border: 1px solid var(--border-hairline);
}

.io-label {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-muted);
  padding-top: 2px;
  flex-shrink: 0;
}

.io-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.io-chip {
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--border-hairline);
  background-color: var(--bg-panel);
  color: var(--text-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.io-chip.is-on {
  background-color: var(--accent-primary);
  border-color: var(--accent-primary);
  color: var(--text-inverse);
}

.io-chip--valve {
  background-color: var(--accent-ok-soft);
  border-color: var(--accent-ok-border);
  color: var(--accent-ok);
}

.io-chip--valve.is-throttled {
  background-color: var(--accent-warn-soft);
  border-color: var(--accent-warn-border);
  color: var(--accent-warn);
}

.io-empty {
  font-size: 10.5px;
  color: var(--text-muted);
}

/* Re-open tab */
.reopen-tab {
  position: fixed;
  top: calc(var(--topbar-height) + 14px);
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
  transition: transform 140ms var(--ease-studio), border-color 150ms ease;
}

.reopen-tab:hover {
  border-color: var(--accent-primary);
  color: var(--accent-primary);
}

.reopen-tab:active {
  transform: scale(0.96);
}

.reopen-tab--right {
  right: 12px;
}

@media (max-width: 900px) {
  .drawer-right {
    top: 108px;
    left: 8px;
    right: 8px;
    width: auto;
    bottom: 132px;
    max-width: 360px;
    margin-left: auto;
  }

  .reopen-tab--right {
    top: 110px;
  }
}
</style>
