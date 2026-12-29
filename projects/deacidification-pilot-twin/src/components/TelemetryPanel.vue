<script setup lang="ts">
import * as echarts from 'echarts'
import {
  Activity,
  Bell,
  Bug,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LineChart,
  RotateCw,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LAB_BENCHMARK_ISOLATION_NOTE } from '@/core/batchLedger'
import { PARAM_SCHEMA_LIST, PARAM_SCHEMA_MAP } from '@/core/paramSchema'
import { EQUIPMENT_LIST, type ControlTagId, type EquipmentId } from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const emit = defineEmits<{
  (e: 'close'): void
}>()

const store = usePlantStore()

type TelemetryTab = 'trend' | 'alarms' | 'audit' | 'ledger' | 'debug'
const activeTab = ref<TelemetryTab>('trend')
const chartRef = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
let chart: echarts.ECharts | null = null
let chartInitialized = false
let lastThemeRendered: 'dark' | 'light' | null = null

const labCsvText = ref('')
const labFeedback = ref<string | null>(null)

const kpis = computed(() => {
  const t = store.snapshot?.tags
  if (!t) return []
  return [
    {
      tag: 'AI-01',
      label: '在线酸价',
      value: t['AI-01'].toFixed(2),
      unit: 'mgKOH/g',
      alarm: t['AI-01'] > 2.0,
    },
    {
      tag: 'TIC-01',
      label: '反应釜温',
      value: t['TIC-01'].toFixed(1),
      unit: '°C',
      alarm: t['TIC-01'] >= 78,
    },
    {
      tag: 'LI-03',
      label: '釜内液位',
      value: t['LI-03'].toFixed(1),
      unit: '%',
      alarm: t['LI-03'] < 25,
    },
    {
      tag: 'PIC-01',
      label: '脱水真空',
      value: t['PIC-01'].toFixed(1),
      unit: 'kPa',
      alarm: t['PIC-01'] > -30,
    },
  ]
})

const ledger = computed(() => store.snapshot?.batchLedger)

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return m > 0 ? `${m}m ${r}s` : `${r}s`
}

function downloadText(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function mapLabPointsToCategories(labels: string[], times: number[]): (number | null)[] {
  const out: (number | null)[] = new Array(labels.length).fill(null)
  if (store.labPoints.length === 0 || times.length === 0) return out
  for (const pt of store.labPoints) {
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < times.length; i++) {
      const d = Math.abs(times[i] - pt.timestampSec)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    out[bestIdx] = pt.labAcidValue
  }
  return out
}

function initChartOptions(): void {
  if (!chart) return
  const isDark = store.themeMode === 'dark'
  lastThemeRendered = store.themeMode

  const axisTextColor = isDark ? '#94a3b8' : '#64748b'
  const axisLineColor = isDark ? 'rgba(148, 163, 184, 0.24)' : '#e2e8f0'
  const splitLineColor = isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9'
  const legendColor = isDark ? '#cbd5e1' : '#475569'
  const tooltipBg = isDark ? 'rgba(9, 15, 28, 0.96)' : 'rgba(255, 255, 255, 0.96)'
  const tooltipBorder = isDark ? 'rgba(56, 189, 248, 0.36)' : '#cbd5e1'
  const tooltipText = isDark ? '#f8fafc' : '#0f172a'

  const tempColor = isDark ? '#f87171' : '#dc2626'
  const levelColor = isDark ? '#38bdf8' : '#2563eb'
  const acidColor = isDark ? '#fbbf24' : '#d97706'

  chart.setOption(
    {
      animation: false,
      backgroundColor: 'transparent',
      grid: { left: 38, right: 38, top: 44, bottom: 24 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 11 },
      },
      legend: {
        top: 0,
        left: 'center',
        itemGap: 8,
        textStyle: { fontSize: 10, color: legendColor },
        itemWidth: 10,
        itemHeight: 6,
      },
      xAxis: {
        type: 'category',
        data: [],
        axisLabel: { fontSize: 10, color: axisTextColor },
        axisLine: { lineStyle: { color: axisLineColor } },
      },
      yAxis: [
        {
          type: 'value',
          name: '°C / %',
          nameGap: 8,
          nameTextStyle: { fontSize: 10, color: axisTextColor, align: 'left', padding: [0, 0, 0, -18] },
          min: 0,
          max: 105,
          splitLine: { lineStyle: { color: splitLineColor } },
          axisLabel: { fontSize: 10, color: axisTextColor },
        },
        {
          type: 'value',
          name: '酸价',
          nameGap: 8,
          nameTextStyle: { fontSize: 10, color: axisTextColor, align: 'right', padding: [0, -14, 0, 0] },
          min: 0,
          max: 6.5,
          splitLine: { show: false },
          axisLabel: { fontSize: 10, color: axisTextColor },
        },
      ],
      series: [
        {
          name: '釜温 TIC-01',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          smooth: true,
          lineStyle: {
            width: 2,
            color: tempColor,
            shadowBlur: isDark ? 6 : 0,
            shadowColor: isDark ? 'rgba(248, 113, 113, 0.45)' : 'transparent',
          },
          data: [],
        },
        {
          name: '液位 LI-03',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          smooth: true,
          lineStyle: {
            width: 2,
            color: levelColor,
            shadowBlur: isDark ? 6 : 0,
            shadowColor: isDark ? 'rgba(56, 189, 248, 0.45)' : 'transparent',
          },
          data: [],
        },
        {
          name: '酸价 AI-01',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          smooth: true,
          lineStyle: {
            width: 2,
            color: acidColor,
            shadowBlur: isDark ? 6 : 0,
            shadowColor: isDark ? 'rgba(251, 191, 36, 0.45)' : 'transparent',
          },
          data: [],
        },
        {
          name: '离线滴定',
          type: 'scatter',
          yAxisIndex: 1,
          symbolSize: 7,
          itemStyle: { color: '#22c55e', borderColor: '#ffffff', borderWidth: 1 },
          data: [],
        },
      ],
    },
    true,
  )
  chartInitialized = true
}

/** R06 增量数据刷新（避免每次全量重建配置；仅在主题切换时重置主题样式） */
function updateChartData(): void {
  if (!chart) return
  if (!chartInitialized || lastThemeRendered !== store.themeMode) {
    initChartOptions()
  }
  // 趋势图仅取最近 180 点保持清晰流畅，完整 1800 点由回放与报表保留
  const full = store.history
  const list = full.length > 180 ? full.slice(-180) : full
  const labels = list.map((p) => p.timeLabel)
  const times = list.map((p) => p.simTimeSec)
  const labSeries = mapLabPointsToCategories(labels, times)

  chart.setOption(
    {
      xAxis: { data: labels },
      series: [
        { data: list.map((p) => p.temperature) },
        { data: list.map((p) => p.level) },
        { data: list.map((p) => p.acidValue) },
        { data: labSeries },
      ],
    },
    { notMerge: false, lazyUpdate: true },
  )
}

function ensureChartMounted(): void {
  if (activeTab.value !== 'trend') return
  if (!chartRef.value) return
  if (!chart) {
    chart = echarts.init(chartRef.value)
    chartInitialized = false
  }
  updateChartData()
  chart.resize()
}

onMounted(() => {
  ensureChartMounted()
  window.addEventListener('resize', handleResize)
})

function handleResize(): void {
  chart?.resize()
}

watch(
  () => [store.history, store.labPoints],
  () => {
    if (activeTab.value === 'trend') updateChartData()
  },
)

watch(
  () => store.themeMode,
  () => {
    if (activeTab.value === 'trend') updateChartData()
  },
)

watch(activeTab, async (tab) => {
  if (tab === 'trend') {
    await nextTick()
    ensureChartMounted()
  }
})

watch(
  () => store.uiMode,
  (mode) => {
    if (mode === 'debug') {
      activeTab.value = 'debug'
    }
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  chart?.dispose()
  chart = null
})

function jumpToSuggestedTag(tagId: string): void {
  const schema = PARAM_SCHEMA_MAP[tagId]
  if (schema?.equipmentId) {
    store.selectEquipment(schema.equipmentId as EquipmentId)
  }
}

function getEquipmentName(id: EquipmentId): string {
  const eq = EQUIPMENT_LIST.find((e) => e.id === id)
  return eq ? `${eq.code} ${eq.name}` : id
}

function onExportAuditCsv(): void {
  const csv = store.exportAuditLogCsv()
  downloadText(`reactor-audit-${Date.now()}.csv`, csv)
}

function onExportLedgerCsv(): void {
  const csv = store.exportBatchLedgerCsv()
  if (csv) downloadText(`reactor-batch-report-${Date.now()}.csv`, csv)
}

function onImportLabCsvText(): void {
  const res = store.importOfflineTitrationCsv(labCsvText.value)
  if (res.ok) {
    labFeedback.value = `已导入 ${store.labPoints.length} 条离线滴定记录（仅偏差核对，未改动仿真）`
  } else {
    labFeedback.value = `校验失败（${res.errors.length} 处错误），已拒绝覆盖`
  }
}

function onImportSampleCsv(): void {
  const t = Math.max(10, Math.floor(store.snapshot?.simTimeSec ?? 30))
  const sample = [
    'timestamp_sec,lab_acid_value_mgkoh_g,note',
    `${Math.max(0, t - 20)},0.92,中试取样滴定#1`,
    `${Math.max(0, t - 10)},0.88,中试取样滴定#2`,
    `${t},0.85,终检复核滴定#3`,
  ].join('\n')
  labCsvText.value = sample
  onImportLabCsvText()
}

function onCsvFileSelected(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    labCsvText.value = String(reader.result ?? '')
    onImportLabCsvText()
  }
  reader.readAsText(file, 'utf-8')
}

function getDebugParamValue(id: string, writable: boolean, precision: number): string {
  const snap = store.snapshot
  if (!snap) return '--'
  if (writable) {
    const val = snap.controls[id as ControlTagId]
    return val !== undefined ? String(val) : '--'
  }
  const val = snap.tags[id]
  return val !== undefined ? val.toFixed(precision) : '--'
}

function onClose(): void {
  store.setShowRightPanel(false)
  emit('close')
}
</script>

<template>
  <aside class="telemetry-drawer panel-card" aria-label="实时遥测、报警、审计与台账抽屉">
    <div class="drawer-head">
      <div class="section-head">
        <LineChart :size="15" />
        <span>监控与运维工作台</span>
      </div>
      <button class="close-btn" title="收起遥测抽屉" aria-label="收起遥测抽屉" @click="onClose">
        <X :size="14" />
      </button>
    </div>

    <!-- 多页签导航 -->
    <nav class="tab-bar" role="tablist">
      <button
        class="tab-btn"
        :class="{ active: activeTab === 'trend' }"
        role="tab"
        @click="activeTab = 'trend'"
      >
        <Activity :size="12" />
        <span>趋势</span>
      </button>
      <button
        class="tab-btn"
        :class="{ active: activeTab === 'alarms' }"
        role="tab"
        @click="activeTab = 'alarms'"
      >
        <Bell :size="12" />
        <span>报警</span>
        <em v-if="store.alarmCounts.active > 0" class="tab-badge danger">
          {{ store.alarmCounts.active }}
        </em>
      </button>
      <button
        class="tab-btn"
        :class="{ active: activeTab === 'audit' }"
        role="tab"
        @click="activeTab = 'audit'"
      >
        <Terminal :size="12" />
        <span>审计</span>
      </button>
      <button
        class="tab-btn"
        :class="{ active: activeTab === 'ledger' }"
        role="tab"
        @click="activeTab = 'ledger'"
      >
        <FileSpreadsheet :size="12" />
        <span>台账</span>
      </button>
      <button
        v-if="store.uiMode === 'debug'"
        class="tab-btn"
        :class="{ active: activeTab === 'debug' }"
        role="tab"
        @click="activeTab = 'debug'"
      >
        <Bug :size="12" />
        <span>调试</span>
      </button>
    </nav>

    <!-- 页签 1：实时趋势与 KPI -->
    <div v-if="activeTab === 'trend'" class="tab-pane">
      <div class="kpi-grid">
        <div v-for="item in kpis" :key="item.tag" class="kpi-card" :class="{ alarm: item.alarm }">
          <div class="kpi-top">
            <span class="kpi-label">{{ item.label }}</span>
            <span class="kpi-tag">{{ item.tag }}</span>
          </div>
          <div class="kpi-val">
            {{ item.value }} <small>{{ item.unit }}</small>
          </div>
        </div>
      </div>

      <div ref="chartRef" class="chart-box" />

      <div class="divider" />

      <div class="mini-head">
        <span>当前活动联锁 ({{ store.alarmCounts.active }})</span>
        <button class="text-link" @click="activeTab = 'alarms'">查看生命周期 →</button>
      </div>
      <div class="alarm-list">
        <div v-if="!store.snapshot || store.snapshot.alarms.length === 0" class="alarm-empty">
          <CheckCircle2 :size="14" />
          <span>全线运行正常，无触发联锁</span>
        </div>
        <div
          v-for="alm in store.snapshot?.alarms ?? []"
          :key="alm.id"
          class="alarm-item"
          :class="alm.severity"
          @click="store.selectEquipment(alm.equipmentId)"
        >
          <div class="alarm-tag">{{ alm.tagId }}</div>
          <div class="alarm-msg">{{ alm.message }}</div>
        </div>
      </div>
    </div>

    <!-- 页签 2：结构化报警生命周期（Ack 与恢复严格分离） -->
    <div v-else-if="activeTab === 'alarms'" class="tab-pane">
      <div class="alarm-summary">
        <span class="pill-stat danger">活动中 {{ store.alarmCounts.active }}</span>
        <span class="pill-stat warn">未确认 {{ store.alarmCounts.unacked }}</span>
        <span class="pill-stat">已恢复 {{ store.alarmCounts.cleared }}</span>
        <button
          class="btn mini-btn"
          :disabled="store.alarmCounts.unacked === 0"
          title="人工确认不会消除真实联锁条件"
          @click="store.acknowledgeAllAlarms()"
        >
          <CheckCheck :size="12" />
          <span>全部确认</span>
        </button>
      </div>

      <div v-if="store.trackedAlarms.length === 0" class="alarm-empty">
        <CheckCircle2 :size="15" />
        <span>尚无历史报警记录</span>
      </div>

      <div v-else class="tracked-list">
        <article
          v-for="alm in store.trackedAlarms"
          :key="alm.key"
          class="tracked-card"
          :class="[alm.severity, alm.condition]"
        >
          <div class="tracked-top">
            <div class="tracked-id">
              <strong class="mono">{{ alm.ruleId }}</strong>
              <span class="badge" :class="alm.condition">
                {{ alm.condition === 'active' ? '联锁中' : '已恢复' }}
              </span>
              <span class="badge" :class="alm.ackState">
                {{ alm.acked ? '已确认' : '未确认' }}
              </span>
            </div>
            <button
              v-if="!alm.acked"
              class="ack-btn"
              title="人工确认（不篡改工艺量，不解除联锁）"
              @click="store.acknowledgeAlarm(alm.key)"
            >
              <Check :size="12" />
              <span>确认</span>
            </button>
          </div>

          <div class="tracked-msg">{{ alm.message }}</div>

          <div class="tracked-meta mono">
            <span>{{ getEquipmentName(alm.equipmentId) }}</span>
            <span>持续 {{ formatDuration(alm.durationSec) }} · 累计 {{ alm.count }} 次</span>
          </div>

          <div class="cause-box">
            <strong>可能原因：</strong>{{ alm.possibleCause }}
          </div>

          <div class="suggest-row">
            <span class="muted">核查测点：</span>
            <button
              v-for="tid in alm.suggestedTags"
              :key="tid"
              class="suggest-chip mono"
              @click="jumpToSuggestedTag(tid)"
            >
              {{ tid }}
            </button>
          </div>
        </article>
      </div>
    </div>

    <!-- 页签 3：只读操作审计日志 -->
    <div v-else-if="activeTab === 'audit'" class="tab-pane">
      <div class="mini-head">
        <span>只读操作审计 ({{ store.auditEntries.length }} 条)</span>
        <button
          class="btn mini-btn"
          :disabled="store.auditEntries.length === 0"
          @click="onExportAuditCsv"
        >
          <Download :size="12" />
          <span>导出 CSV</span>
        </button>
      </div>

      <div v-if="store.auditEntries.length === 0" class="alarm-empty">
        <span>暂无操作审计记录（下发设定、注入故障、确认报警后自动记录）</span>
      </div>

      <div v-else class="audit-list">
        <div v-for="entry in store.auditEntries" :key="entry.id" class="audit-row">
          <div class="audit-top mono">
            <span>{{ entry.id }}</span>
            <span>t={{ entry.simTimeSec.toFixed(1) }}s</span>
          </div>
          <div class="audit-sum">{{ entry.summary }}</div>
          <div v-if="entry.plcAddress" class="audit-plc mono muted">{{ entry.plcAddress }}</div>
        </div>
      </div>
    </div>

    <!-- 页签 4：批次脱酸台账与离线滴定 CSV 对标 -->
    <div v-else-if="activeTab === 'ledger'" class="tab-pane">
      <div class="mini-head">
        <span>批次脱酸台账</span>
        <button class="btn mini-btn" :disabled="!ledger" @click="onExportLedgerCsv">
          <Download :size="12" />
          <span>导出日报 CSV</span>
        </button>
      </div>

      <div v-if="ledger" class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">批处理时长</span>
            <span class="kpi-tag">{{ ledger.batchId }}</span>
          </div>
          <div class="kpi-val">{{ formatDuration(ledger.elapsedSec) }}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">实时脱酸率</span>
            <span class="kpi-tag">vs {{ ledger.initialAcidValue }}</span>
          </div>
          <div class="kpi-val">{{ ledger.deacidificationRatePct.toFixed(1) }} <small>%</small></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">累计脱水量</span>
            <span class="kpi-tag">LI-04</span>
          </div>
          <div class="kpi-val">{{ ledger.dehydratedWaterL.toFixed(3) }} <small>L</small></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">三电机电耗</span>
            <span class="kpi-tag">仿真估算</span>
          </div>
          <div class="kpi-val">{{ ledger.estimatedEnergyKwh.toFixed(4) }} <small>kWh</small></div>
        </div>
      </div>
      <p v-if="ledger" class="note-line">{{ ledger.energyNote }}</p>

      <div class="divider" />

      <div class="mini-head">
        <span>离线滴定 CSV 偏差对标</span>
        <div class="inline-btns">
          <button class="text-link" @click="onImportSampleCsv">填入示例</button>
          <button class="text-link" @click="fileInputRef?.click()">
            <Upload :size="11" /> 选文件
          </button>
          <input
            ref="fileInputRef"
            type="file"
            accept=".csv,text/csv"
            class="hidden-file"
            @change="onCsvFileSelected"
          />
        </div>
      </div>

      <textarea
        v-model="labCsvText"
        rows="4"
        class="csv-input mono"
        placeholder="timestamp_sec,lab_acid_value_mgkoh_g,note&#10;30,0.92,化验室滴定复核"
      />

      <div class="inline-btns">
        <button class="btn btn-primary mini-btn" @click="onImportLabCsvText">校验并叠点对标</button>
        <button
          v-if="store.labPoints.length > 0"
          class="btn mini-btn"
          @click="store.clearOfflineTitration()"
        >
          <Trash2 :size="12" />
          <span>清除</span>
        </button>
      </div>

      <p v-if="labFeedback" class="note-line accent">{{ labFeedback }}</p>

      <div v-if="store.labCsvErrors.length > 0" class="error-box">
        <div v-for="(err, idx) in store.labCsvErrors" :key="idx">
          {{ err.message }}
        </div>
      </div>

      <div v-if="store.labDeviationSummary.matchedCount > 0" class="dev-card">
        <div class="dev-row">
          <span>配对点数</span>
          <strong class="mono">{{ store.labDeviationSummary.matchedCount }}</strong>
        </div>
        <div class="dev-row">
          <span>平均绝对偏差</span>
          <strong class="mono">{{ store.labDeviationSummary.meanAbsDeviation.toFixed(3) }} mgKOH/g</strong>
        </div>
        <div class="dev-row">
          <span>最大绝对偏差</span>
          <strong class="mono">{{ store.labDeviationSummary.maxAbsDeviation.toFixed(3) }} mgKOH/g</strong>
        </div>
        <p class="note-line">{{ LAB_BENCHMARK_ISOLATION_NOTE }}</p>
      </div>
    </div>

    <!-- 页签 5：调试模式诊断（FPS / Draw Calls / 三角面 / DB1-DB2 / WS / 原始快照） -->
    <div v-else-if="activeTab === 'debug'" class="tab-pane">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">渲染帧率</span>
            <span class="kpi-tag">降级 L{{ store.perfStats.degradeLevel }}</span>
          </div>
          <div class="kpi-val">
            {{ store.perfStats.fps.toFixed(0) }} <small>FPS</small>
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">Draw Calls</span>
            <span class="kpi-tag">{{ store.perfStats.frameMs.toFixed(1) }} ms</span>
          </div>
          <div class="kpi-val">{{ store.perfStats.drawCalls }}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">三角面数</span>
            <span class="kpi-tag">{{ store.modelLoadState.source }}</span>
          </div>
          <div class="kpi-val">{{ (store.perfStats.triangles / 1000).toFixed(1) }} <small>k</small></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-label">数据质量位</span>
            <span class="kpi-tag">{{ store.dataSourceMode }}</span>
          </div>
          <div class="kpi-val mono">{{ store.snapshot?.tagQuality ?? 'disconnected' }}</div>
        </div>
      </div>

      <div v-if="store.wsDiagnostics" class="debug-block">
        <div class="mini-head">
          <span>PLC WebSocket 诊断</span>
          <button class="btn mini-btn" @click="store.reconnectWsNow()">
            <RotateCw :size="11" />
            <span>重连</span>
          </button>
        </div>
        <div class="mono small muted">
          重连次数: {{ store.wsDiagnostics.reconnectAttempt }} · 损坏帧:
          {{ store.wsDiagnostics.malformedFrameCount }} · 外发帧:
          {{ store.wsDiagnostics.outboundFrameCount }} · 延迟:
          {{ store.wsDiagnostics.latencyMs ?? '--' }} ms
        </div>
      </div>

      <div class="debug-block">
        <div class="mini-head">
          <span>36 项 PLC 地址映射 (DB1 / DB2)</span>
          <span class="mono muted">{{ PARAM_SCHEMA_LIST.length }} 点</span>
        </div>
        <div class="db-list mono">
          <div v-for="p in PARAM_SCHEMA_LIST" :key="p.id" class="db-row">
            <span>{{ p.id }}</span>
            <span class="muted">{{ p.plcAddress }}</span>
            <span>{{ getDebugParamValue(p.id, Boolean(p.writable), p.precision) }}</span>
          </div>
        </div>
      </div>

      <div class="debug-block">
        <div class="mini-head"><span>原始快照 JSON 摘要</span></div>
        <pre class="json-box mono">{{
          JSON.stringify(
            {
              simTimeSec: store.snapshot?.simTimeSec,
              tagQuality: store.snapshot?.tagQuality,
              activeFault: store.snapshot?.activeFault,
              interlocks: store.snapshot?.interlocks,
              effectiveControls: store.snapshot?.effectiveControls,
              selectedEquipmentId: store.selectedEquipmentId,
              selectedPartNode: store.selectedPart?.nodeName ?? null,
            },
            null,
            2,
          )
        }}</pre>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.telemetry-drawer {
  position: fixed;
  top: 70px;
  right: 14px;
  bottom: 14px;
  width: 326px;
  z-index: 19;
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  overflow: hidden;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.section-head {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.tab-bar {
  display: flex;
  gap: 3px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
}

.tab-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-height: 28px;
  padding: 0 5px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.tab-btn.active {
  background: var(--accent-blue);
  color: #ffffff;
}

.tab-badge {
  font-style: normal;
  padding: 0 4px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 700;
  background: var(--accent-red);
  color: #ffffff;
}

.tab-pane {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-right: 2px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.kpi-card {
  padding: 8px 9px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
}

.kpi-card.alarm {
  background: var(--accent-red-soft);
  border-color: var(--accent-red-border);
}

.kpi-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 3px;
}

.kpi-label {
  font-size: 11px;
  color: var(--text-secondary);
}

.kpi-tag {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 9.8px;
  color: var(--text-muted);
}

.kpi-val {
  font-size: 16px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}

.kpi-card.alarm .kpi-val {
  color: var(--accent-red);
}

.kpi-val small {
  font-size: 10.5px;
  font-weight: 400;
  color: var(--text-muted);
}

.chart-box {
  width: 100%;
  height: 215px;
  flex-shrink: 0;
}

.divider {
  height: 1px;
  background: var(--border-subtle);
}

.mini-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.text-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: none;
  background: transparent;
  color: var(--accent-cyan);
  font-size: 11px;
  cursor: pointer;
}

.text-link:hover {
  text-decoration: underline;
}

.mini-btn {
  min-height: 26px;
  padding: 0 8px;
  font-size: 11px;
}

.alarm-list,
.tracked-list,
.audit-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.alarm-empty {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  color: var(--text-secondary);
  font-size: 11.5px;
}

.alarm-item {
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  border-left: 3px solid var(--accent-amber);
  background: var(--accent-amber-soft);
  cursor: pointer;
}

.alarm-item.critical {
  border-left-color: var(--accent-red);
  background: var(--accent-red-soft);
}

.alarm-tag {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
  color: var(--accent-red);
}

.alarm-item.warning .alarm-tag {
  color: var(--accent-amber);
}

.alarm-msg {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-primary);
}

.alarm-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  flex-wrap: wrap;
}

.pill-stat {
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--bg-muted);
  color: var(--text-secondary);
}

.pill-stat.danger {
  background: var(--accent-red-soft);
  color: var(--accent-red);
}

.pill-stat.warn {
  background: var(--accent-amber-soft);
  color: var(--accent-amber);
}

.tracked-card {
  padding: 8px 9px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--accent-amber);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.tracked-card.critical {
  border-left-color: var(--accent-red);
}

.tracked-card.cleared {
  opacity: 0.72;
}

.tracked-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.tracked-id {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  font-size: 11.5px;
}

.badge {
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
}

.badge.active {
  background: var(--accent-red-soft);
  color: var(--accent-red);
}

.badge.cleared {
  background: rgba(34, 197, 94, 0.16);
  color: #22c55e;
}

.badge.unacked {
  background: var(--accent-amber-soft);
  color: var(--accent-amber);
}

.badge.acked {
  background: var(--accent-blue-soft);
  color: var(--accent-cyan);
}

.ack-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border: 1px solid var(--accent-blue-border);
  border-radius: 6px;
  background: var(--accent-blue-soft);
  color: var(--accent-cyan);
  font-size: 11px;
  cursor: pointer;
}

.tracked-msg {
  font-size: 11.5px;
  line-height: 1.4;
}

.tracked-meta {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--text-muted);
}

.cause-box {
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.4;
  padding: 4px 6px;
  border-radius: 5px;
  background: var(--bg-surface-solid);
}

.suggest-row {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  font-size: 10.5px;
}

.suggest-chip {
  padding: 1px 6px;
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  background: var(--bg-surface-solid);
  color: var(--accent-cyan);
  font-size: 10px;
  cursor: pointer;
}

.audit-row {
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.audit-top {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--text-muted);
}

.audit-sum {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-primary);
}

.audit-plc {
  font-size: 10px;
}

.note-line {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.4;
}

.note-line.accent {
  color: var(--accent-cyan);
}

.inline-btns {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hidden-file {
  display: none;
}

.csv-input {
  width: 100%;
  padding: 7px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-surface-solid);
  color: var(--text-primary);
  font-size: 11px;
  resize: vertical;
}

.error-box {
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  background: var(--accent-red-soft);
  border: 1px solid var(--accent-red-border);
  color: var(--accent-red);
  font-size: 11px;
  line-height: 1.4;
}

.dev-card {
  padding: 8px 9px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dev-row {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
}

.debug-block {
  padding: 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.db-list {
  max-height: 148px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 10.5px;
}

.db-row {
  display: grid;
  grid-template-columns: 1fr 86px 56px;
  gap: 4px;
  padding: 2px 4px;
  border-bottom: 1px solid var(--border-subtle);
}

.json-box {
  max-height: 140px;
  overflow: auto;
  font-size: 10px;
  color: var(--accent-cyan);
  background: var(--bg-surface-solid);
  padding: 6px 8px;
  border-radius: 6px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.small {
  font-size: 11px;
}

.muted {
  color: var(--text-muted);
}
</style>
