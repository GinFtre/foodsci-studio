<script setup lang="ts">
import * as echarts from 'echarts'
import { AlertTriangle, Check, ShieldAlert, Sparkles, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { formatParamValue } from '@/core/paramSchema'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()
const chartRef = ref<HTMLElement | null>(null)
let chart: echarts.ECharts | null = null

const modal = computed(() => store.previewModal)
const whatIf = computed(() => modal.value.whatIfResult)
const plcAction = computed(() => modal.value.pendingPlcAction)

function renderWhatIfChart(): void {
  if (!chartRef.value || !whatIf.value) return
  if (!chart) {
    chart = echarts.init(chartRef.value)
  }

  const res = whatIf.value
  const isDark = store.themeMode === 'dark'
  const axisColor = isDark ? '#94a3b8' : '#64748b'
  const splitColor = isDark ? 'rgba(148, 163, 184, 0.14)' : '#f1f5f9'
  const legendColor = isDark ? '#cbd5e1' : '#334155'
  const tooltipBg = isDark ? 'rgba(9, 15, 28, 0.96)' : '#ffffff'
  const tooltipBorder = isDark ? 'rgba(56, 189, 248, 0.36)' : '#cbd5e1'
  const tooltipText = isDark ? '#f8fafc' : '#0f172a'

  const labels = res.baseline.map((p) => `+${Math.round(p.offsetSec)}s`)

  chart.setOption({
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 42, right: 42, top: 44, bottom: 26 },
    tooltip: {
      trigger: 'axis',
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      borderWidth: 1,
      textStyle: { color: tooltipText, fontSize: 11.5 },
    },
    legend: {
      top: 0,
      textStyle: { color: legendColor, fontSize: 11 },
      itemWidth: 14,
      itemHeight: 6,
    },
    xAxis: {
      type: 'category',
      data: labels,
      axisLabel: { color: axisColor, fontSize: 10 },
      axisLine: { lineStyle: { color: splitColor } },
    },
    yAxis: [
      {
        type: 'value',
        name: '°C / %',
        nameTextStyle: { color: axisColor, fontSize: 10 },
        min: 0,
        max: 110,
        splitLine: { lineStyle: { color: splitColor } },
        axisLabel: { color: axisColor, fontSize: 10 },
      },
      {
        type: 'value',
        name: '酸价',
        nameTextStyle: { color: axisColor, fontSize: 10 },
        min: 0,
        max: 6.5,
        splitLine: { show: false },
        axisLabel: { color: axisColor, fontSize: 10 },
      },
    ],
    series: [
      {
        name: '基线 酸价',
        type: 'line',
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { width: 1.6, type: 'dashed', color: '#94a3b8' },
        data: res.baseline.map((p) => Number(p.ai01.toFixed(2))),
      },
      {
        name: '预演 酸价 AI-01',
        type: 'line',
        yAxisIndex: 1,
        showSymbol: false,
        lineStyle: { width: 2.5, color: '#f59e0b' },
        data: res.projected.map((p) => Number(p.ai01.toFixed(2))),
      },
      {
        name: '基线 釜温',
        type: 'line',
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 1.4, type: 'dashed', color: '#fca5a5' },
        data: res.baseline.map((p) => Number(p.tic01.toFixed(1))),
      },
      {
        name: '预演 釜温 TIC-01',
        type: 'line',
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 2.2, color: '#ef4444' },
        data: res.projected.map((p) => Number(p.tic01.toFixed(1))),
      },
      {
        name: '预演 液位 LI-03',
        type: 'line',
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 2.2, color: '#38bdf8' },
        data: res.projected.map((p) => Number(p.li03.toFixed(1))),
      },
    ],
  })
}

watch(
  () => [modal.value.open, modal.value.mode, modal.value.whatIfResult, store.themeMode],
  async () => {
    if (modal.value.open && modal.value.mode === 'whatif' && whatIf.value) {
      await nextTick()
      renderWhatIfChart()
      chart?.resize()
    } else if (!modal.value.open && chart) {
      chart.dispose()
      chart = null
    }
  },
)

onBeforeUnmount(() => {
  chart?.dispose()
  chart = null
})

function onCancel(): void {
  store.closePreviewModal()
}

function onConfirm(): void {
  store.confirmPreviewModal()
}
</script>

<template>
  <Transition name="toolbar-drop">
    <div
      v-if="modal.open"
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="modal.mode === 'whatif' ? '未来 5 分钟 What-if 指令预演' : '外部 PLC 写入二次确认'"
      @click.self="onCancel"
    >
      <!-- 模式 A：未来 5 min What-if 沙箱预演 -->
      <div v-if="modal.mode === 'whatif' && whatIf" class="modal-card panel-card">
        <div class="modal-head">
          <div class="head-title">
            <Sparkles :size="16" class="accent-icon" />
            <div>
              <h2>未来 5 分钟 What-if 指令预演（沙箱零污染对照）</h2>
              <p class="sub">
                起点 t = {{ whatIf.baseSimTimeSec.toFixed(1) }} s · 推演时长
                {{ whatIf.horizonSec }} s ·
                {{ whatIf.rampDurationSec > 0 ? `渐变 ${whatIf.rampDurationSec}s` : '立即阶跃' }}
              </p>
            </div>
          </div>
          <button class="close-btn" title="取消预演（不修改主时钟与设定）" @click="onCancel">
            <X :size="15" />
          </button>
        </div>

        <!-- 终态对比摘要 -->
        <div class="summary-grid">
          <div class="sum-card">
            <span class="sum-label">终态在线酸价 AI-01</span>
            <div class="sum-vals">
              <span class="base-val">{{ whatIf.baselineEnd.tags['AI-01'].toFixed(2) }}</span>
              <span class="arrow">→</span>
              <strong
                class="proj-val"
                :class="{ danger: whatIf.projectedEnd.tags['AI-01'] > 2.0 }"
              >
                {{ whatIf.projectedEnd.tags['AI-01'].toFixed(2) }} mgKOH/g
              </strong>
            </div>
          </div>

          <div class="sum-card">
            <span class="sum-label">终态反应釜温 TIC-01</span>
            <div class="sum-vals">
              <span class="base-val">{{ whatIf.baselineEnd.tags['TIC-01'].toFixed(1) }}</span>
              <span class="arrow">→</span>
              <strong
                class="proj-val"
                :class="{ danger: whatIf.projectedEnd.tags['TIC-01'] >= 78 }"
              >
                {{ whatIf.projectedEnd.tags['TIC-01'].toFixed(1) }} °C
              </strong>
            </div>
          </div>

          <div class="sum-card">
            <span class="sum-label">终态釜内液位 LI-03</span>
            <div class="sum-vals">
              <span class="base-val">{{ whatIf.baselineEnd.tags['LI-03'].toFixed(1) }}</span>
              <span class="arrow">→</span>
              <strong
                class="proj-val"
                :class="{ danger: whatIf.projectedEnd.tags['LI-03'] < 25 }"
              >
                {{ whatIf.projectedEnd.tags['LI-03'].toFixed(1) }} %
              </strong>
            </div>
          </div>

          <div class="sum-card">
            <span class="sum-label">终态脱水真空 PIC-01</span>
            <div class="sum-vals">
              <span class="base-val">{{ whatIf.baselineEnd.tags['PIC-01'].toFixed(1) }}</span>
              <span class="arrow">→</span>
              <strong
                class="proj-val"
                :class="{ danger: whatIf.projectedEnd.tags['PIC-01'] > -30 }"
              >
                {{ whatIf.projectedEnd.tags['PIC-01'].toFixed(1) }} kPa
              </strong>
            </div>
          </div>
        </div>

        <div ref="chartRef" class="whatif-chart" />

        <!-- 预演联锁风险预警 -->
        <div v-if="whatIf.triggeredAlarms.length > 0" class="risk-box danger">
          <div class="risk-head">
            <ShieldAlert :size="14" />
            <span>预演检测到 {{ whatIf.triggeredAlarms.length }} 项联锁或工艺告警风险</span>
          </div>
          <ul class="risk-list">
            <li v-for="alm in whatIf.triggeredAlarms" :key="alm.id">
              <span class="mono">+{{ Math.round(alm.firstOffsetSec) }}s</span>
              <strong>{{ alm.tagId }}</strong>：{{ alm.message }}
            </li>
          </ul>
        </div>
        <div v-else class="risk-box ok">
          <Check :size="14" />
          <span>未来 5 分钟推演未触发联锁停机或超限告警，取消关闭不会污染主仿真状态。</span>
        </div>

        <div class="modal-foot">
          <button class="btn" @click="onCancel">取消（不写入）</button>
          <button class="btn btn-primary" @click="onConfirm">
            <Check :size="14" />
            <span>
              {{ store.dataSourceMode === 'websocket' ? '进入 PLC 二次确认' : '确认并正式下发' }}
            </span>
          </button>
        </div>
      </div>

      <!-- 模式 B：外部 PLC 网关强制二次确认 -->
      <div v-else-if="modal.mode === 'plc_confirm' && plcAction" class="modal-card modal-sm panel-card">
        <div class="modal-head">
          <div class="head-title">
            <AlertTriangle :size="17" class="warn-icon" />
            <div>
              <h2>PLC 网关写入安全二次确认</h2>
              <p class="sub">{{ plcAction.summary }}</p>
            </div>
          </div>
          <button class="close-btn" title="取消写入（0 帧外发）" @click="onCancel">
            <X :size="15" />
          </button>
        </div>

        <div v-if="plcAction.changes && plcAction.changes.length > 0" class="change-table-wrap">
          <table class="change-table">
            <thead>
              <tr>
                <th>位号 / 参数</th>
                <th>PLC 地址</th>
                <th>旧值 → 新值</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="c in plcAction.changes" :key="c.tagId">
                <td>
                  <div class="mono bold">{{ c.tagId }}</div>
                  <div class="muted small">{{ c.label }}</div>
                </td>
                <td class="mono">{{ c.plcAddress }}</td>
                <td class="mono">
                  <span class="muted">{{ formatParamValue(c.tagId, c.oldValue, false) }}</span>
                  <span class="arrow">→</span>
                  <strong class="accent">{{ formatParamValue(c.tagId, c.newValue, true) }}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="plcAction.risks.length > 0" class="risk-box danger">
          <div class="risk-head">
            <ShieldAlert :size="14" />
            <span>潜在工艺与联锁风险提示</span>
          </div>
          <ul class="risk-list">
            <li v-for="(r, idx) in plcAction.risks" :key="idx">{{ r }}</li>
          </ul>
        </div>

        <p class="plc-note">
          目标网关：<span class="mono">{{ store.wsUrl }}</span> · 点击“取消”将拦截本次指令，确保
          WebSocket 外发帧数为 0。
        </p>

        <div class="modal-foot">
          <button class="btn" @click="onCancel">取消（不外发）</button>
          <button class="btn btn-danger active" @click="onConfirm">
            <Check :size="14" />
            <span>人工确认写入 PLC</span>
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(2, 6, 23, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.modal-card {
  width: min(760px, 100%);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.modal-sm {
  width: min(560px, 100%);
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.head-title {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}

.head-title h2 {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}

.sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.accent-icon {
  color: var(--accent-cyan);
  margin-top: 2px;
  flex-shrink: 0;
}

.warn-icon {
  color: var(--accent-amber);
  margin-top: 2px;
  flex-shrink: 0;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-subtle);
  border-radius: 7px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.sum-card {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sum-label {
  font-size: 11px;
  color: var(--text-secondary);
}

.sum-vals {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  flex-wrap: wrap;
}

.base-val {
  color: var(--text-muted);
}

.arrow {
  color: var(--text-muted);
  margin: 0 2px;
}

.proj-val {
  color: var(--accent-cyan);
  font-weight: 700;
}

.proj-val.danger {
  color: var(--accent-red);
}

.whatif-chart {
  width: 100%;
  height: 250px;
}

.risk-box {
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.risk-box.danger {
  background: var(--accent-red-soft);
  border: 1px solid var(--accent-red-border);
  color: var(--text-primary);
}

.risk-box.ok {
  flex-direction: row;
  align-items: center;
  gap: 7px;
  background: var(--accent-blue-soft);
  border: 1px solid var(--accent-blue-border);
  color: var(--accent-cyan);
}

.risk-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: var(--accent-red);
}

.risk-list {
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
}

.change-table-wrap {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.change-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.change-table th {
  background: var(--bg-surface-elevated);
  color: var(--text-secondary);
  text-align: left;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.change-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.change-table tr:last-child td {
  border-bottom: none;
}

.plc-note {
  font-size: 11.5px;
  color: var(--text-secondary);
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.bold {
  font-weight: 600;
}

.small {
  font-size: 11px;
}

.muted {
  color: var(--text-muted);
}

.accent {
  color: var(--accent-cyan);
}

@media (max-width: 720px) {
  .summary-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
