<script setup lang="ts">
import { ChevronUp, GitBranch } from 'lucide-vue-next'
import { computed } from 'vue'
import { EQUIPMENT_LIST, type EquipmentId } from '@/core/tags'
import type { CameraPresetKey, FlowKey } from '@/scene/types'
import { EQUIPMENT_TOPOLOGY, usePlantStore } from '@/stores/plantStore'

const props = defineProps<{
  showLeft?: boolean
  showRight?: boolean
}>()

const emit = defineEmits<{
  (e: 'focusEquipment', equipmentId: EquipmentId, preset: CameraPresetKey): void
  (e: 'selectFlow', flowKey: FlowKey): void
}>()

const store = usePlantStore()

interface PfdNodeSpec {
  id: EquipmentId
  code: string
  shortName: string
  x: number
  y: number
  w: number
  h: number
  core?: boolean
}

const nodes: PfdNodeSpec[] = [
  { id: 'RAW_OIL_TANK', code: 'V-101', shortName: '原料油罐', x: 16, y: 20, w: 108, h: 42 },
  { id: 'PREMIX_TANK', code: 'V-102', shortName: '甘油-酶预混', x: 16, y: 74, w: 108, h: 42 },
  { id: 'VACUUM_CONDENSER', code: 'VC-101', shortName: '真空冷凝捕集', x: 258, y: 8, w: 148, h: 36 },
  { id: 'REACTOR_100L', code: 'R-201', shortName: '100L 三电机釜', x: 244, y: 60, w: 176, h: 56, core: true },
  { id: 'SETTLER_1', code: 'S-301', shortName: '一级静置罐', x: 484, y: 58, w: 122, h: 54 },
  { id: 'SETTLER_2', code: 'S-302', shortName: '二级静置罐', x: 660, y: 58, w: 122, h: 54 },
  { id: 'RECOVERY_TANK', code: 'V-401', shortName: '酶回收罐', x: 836, y: 74, w: 118, h: 44 },
  { id: 'FINISHED_TANK', code: 'V-501', shortName: '脱酸成品罐', x: 986, y: 44, w: 118, h: 52 },
]

interface PfdFlowSpec {
  key: FlowKey
  label: string
  palette: 'gold' | 'blue' | 'vacuum' | 'amber'
  d: string
  dashedWhenIdle?: boolean
}

const flowSpecs: PfdFlowSpec[] = [
  {
    key: 'feedOil',
    label: '原料/预混进料',
    palette: 'gold',
    d: 'M 124 41 L 178 41 L 178 88 L 244 88 M 124 95 L 178 95 L 178 88',
  },
  {
    key: 'vacuumExhaust',
    label: '抽真空脱水',
    palette: 'vacuum',
    d: 'M 332 60 L 332 44',
  },
  {
    key: 'reactorOut',
    label: '反应釜出料',
    palette: 'blue',
    d: 'M 420 88 L 484 88',
  },
  {
    key: 'stage1Oil',
    label: '一级上层油',
    palette: 'gold',
    d: 'M 606 76 L 660 76',
  },
  {
    key: 'stage2Oil',
    label: '合格脱酸油',
    palette: 'gold',
    d: 'M 782 70 L 986 70',
  },
  {
    key: 'enzymeCollect',
    label: '锥底酶相回收',
    palette: 'blue',
    d: 'M 545 112 L 545 124 L 836 124 L 836 96 M 721 112 L 721 124',
  },
  {
    key: 'enzymeRecycle',
    label: '甘油-酶套用回流',
    palette: 'blue',
    d: 'M 895 74 L 895 36 L 444 36 L 444 72 L 420 72',
  },
  {
    key: 'finishedFill',
    label: '成品灌装外送',
    palette: 'gold',
    d: 'M 1104 70 L 1138 70',
  },
  {
    key: 'offspecReturn',
    label: '不合格油回流',
    palette: 'amber',
    d: 'M 1045 44 L 1045 16 L 545 16 L 545 58',
    dashedWhenIdle: true,
  },
]

const paletteStroke = computed<Record<PfdFlowSpec['palette'], string>>(() =>
  store.themeMode === 'dark'
    ? {
        gold: '#f59e0b',
        blue: '#38bdf8',
        vacuum: '#94a3b8',
        amber: '#fb923c',
      }
    : {
        gold: '#c88722',
        blue: '#1d6fa5',
        vacuum: '#64748b',
        amber: '#d97706',
      },
)

const alarmByEquipment = computed(() => {
  const map = new Map<EquipmentId, { severity: 'warning' | 'critical'; count: number }>()
  for (const alm of store.snapshot?.alarms ?? []) {
    const prev = map.get(alm.equipmentId)
    if (!prev) {
      map.set(alm.equipmentId, { severity: alm.severity, count: 1 })
    } else {
      map.set(alm.equipmentId, {
        severity: prev.severity === 'critical' || alm.severity === 'critical' ? 'critical' : 'warning',
        count: prev.count + 1,
      })
    }
  }
  return map
})

const highlightedFlows = computed(() => {
  const set = new Set<FlowKey>()
  if (store.selectedFlowKey) {
    set.add(store.selectedFlowKey)
    return set
  }
  if (store.selectedEquipmentId) {
    for (const f of EQUIPMENT_TOPOLOGY[store.selectedEquipmentId].relatedFlows) {
      set.add(f)
    }
  }
  return set
})

function formatNodeMetric(id: EquipmentId): string {
  const t = store.snapshot?.tags
  if (!t) return '--'
  switch (id) {
    case 'RAW_OIL_TANK':
      return `LI-01 ${t['LI-01'].toFixed(0)}%`
    case 'PREMIX_TANK':
      return `LI-02 ${t['LI-02'].toFixed(0)}%  ${t['TI-01'].toFixed(0)}°C`
    case 'VACUUM_CONDENSER':
      return `PIC-01 ${t['PIC-01'].toFixed(0)}kPa  ${t['LI-04'].toFixed(1)}L`
    case 'REACTOR_100L':
      return `${t['TIC-01'].toFixed(1)}°C | ${t['LI-03'].toFixed(0)}% | AV ${t['AI-01'].toFixed(2)}`
    case 'SETTLER_1':
      return `LG-01 ${t['LG-01'].toFixed(0)}%  L ${t['LI-05'].toFixed(0)}%`
    case 'SETTLER_2':
      return `LG-02 ${t['LG-02'].toFixed(0)}%  L ${t['LI-06'].toFixed(0)}%`
    case 'RECOVERY_TANK':
      return `LI-07 ${t['LI-07'].toFixed(0)}%  ${t['PI-02'].toFixed(0)}kPa`
    case 'FINISHED_TANK':
      return `LI-08 ${t['LI-08'].toFixed(0)}%`
  }
}

function isFlowActive(key: FlowKey): boolean {
  return (store.snapshot?.flows[key] ?? 0) > 0.02
}

function isFlowHighlighted(key: FlowKey): boolean {
  if (store.flowHighlightMode === 'all') return isFlowActive(key)
  if (store.flowHighlightMode === 'off') return store.selectedFlowKey === key
  return highlightedFlows.value.has(key)
}

function onClickNode(id: EquipmentId): void {
  if (store.tourActive) store.setTourActive(false)
  const meta = EQUIPMENT_LIST.find((e) => e.id === id)
  store.selectEquipment(id)
  if (meta) {
    store.setActivePreset(meta.cameraPreset)
    emit('focusEquipment', id, meta.cameraPreset)
  }
}

function onClickFlow(key: FlowKey): void {
  store.selectFlow(store.selectedFlowKey === key ? null : key)
  emit('selectFlow', key)
}

const laneStyle = computed(() => {
  const leftOpen = props.showLeft ?? store.showLeftPanel
  const rightOpen = props.showRight ?? store.showRightPanel
  return {
    '--lane-left': leftOpen ? '312px' : '24px',
    '--lane-right': rightOpen ? '336px' : '24px',
  }
})
</script>

<template>
  <Transition name="pfd-fold">
    <section
      v-if="store.pfdExpanded"
      class="pfd-bar panel-card"
      :style="laneStyle"
      aria-label="顶部工艺流程导航（PFD）"
    >
      <div class="pfd-header">
        <div class="pfd-title">
          <GitBranch :size="14" />
          <span>工艺流程导航（点击设备聚焦，点击管线高亮流路）</span>
        </div>

        <div class="pfd-legend">
          <span class="leg"><i class="swatch gold" />油路</span>
          <span class="leg"><i class="swatch blue" />甘油-酶路</span>
          <span class="leg"><i class="swatch vacuum" />真空脱水</span>
          <span class="leg"><i class="swatch amber" />不合格回流</span>
          <button
            class="collapse-btn"
            title="收起工艺流程导航"
            @click="store.setPfdExpanded(false)"
          >
            <ChevronUp :size="14" />
            <span>收起</span>
          </button>
        </div>
      </div>

      <div class="svg-wrap">
        <svg viewBox="0 0 1152 136" class="pfd-svg" role="img" aria-label="100L 脱酸工艺拓扑图">
          <defs>
            <marker
              id="arrow-gold"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" :fill="paletteStroke.gold" />
            </marker>
            <marker
              id="arrow-blue"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" :fill="paletteStroke.blue" />
            </marker>
            <marker
              id="arrow-vacuum"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" :fill="paletteStroke.vacuum" />
            </marker>
            <marker
              id="arrow-amber"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" :fill="paletteStroke.amber" />
            </marker>
          </defs>

          <!-- 9 条工艺流道 -->
          <g v-for="f in flowSpecs" :key="f.key" class="flow-group" @click="onClickFlow(f.key)">
            <title>{{ f.label }}（{{ isFlowActive(f.key) ? '流动中' : '停流/切断' }}）</title>
            <path :d="f.d" class="flow-hit" fill="none" />
            <path
              :d="f.d"
              fill="none"
              :stroke="paletteStroke[f.palette]"
              :stroke-width="isFlowHighlighted(f.key) ? 3.2 : 1.9"
              :stroke-opacity="isFlowActive(f.key) ? (isFlowHighlighted(f.key) ? 1 : 0.72) : 0.28"
              :stroke-dasharray="f.dashedWhenIdle && !isFlowActive(f.key) ? '5 4' : undefined"
              stroke-linecap="round"
              stroke-linejoin="round"
              :marker-end="`url(#arrow-${f.palette})`"
              class="flow-line"
            />
          </g>

          <!-- 8 台工艺设备节点 -->
          <g
            v-for="n in nodes"
            :key="n.id"
            class="pfd-node"
            :class="{
              selected: store.selectedEquipmentId === n.id,
              hovered: store.hoveredEquipmentId === n.id,
              core: n.core,
              critical: alarmByEquipment.get(n.id)?.severity === 'critical',
              warning: alarmByEquipment.get(n.id)?.severity === 'warning',
            }"
            @click="onClickNode(n.id)"
            @mouseenter="store.setHoveredEquipment(n.id)"
            @mouseleave="store.setHoveredEquipment(null)"
          >
            <rect
              :x="n.x"
              :y="n.y"
              :width="n.w"
              :height="n.h"
              rx="7"
              class="node-box"
            />
            <text :x="n.x + 8" :y="n.y + 15" class="node-code">{{ n.code }}</text>
            <text :x="n.x + 48" :y="n.y + 15" class="node-name">{{ n.shortName }}</text>
            <text :x="n.x + 8" :y="n.y + n.h - 9" class="node-metric">
              {{ formatNodeMetric(n.id) }}
            </text>

            <!-- 联锁/告警角标 -->
            <g v-if="alarmByEquipment.has(n.id)">
              <circle
                :cx="n.x + n.w - 9"
                :cy="n.y + 9"
                r="7"
                :fill="alarmByEquipment.get(n.id)?.severity === 'critical' ? '#ef4444' : '#f59e0b'"
              />
              <text
                :x="n.x + n.w - 9"
                :y="n.y + 12.5"
                text-anchor="middle"
                class="alarm-badge-txt"
              >
                {{ alarmByEquipment.get(n.id)?.count }}
              </text>
            </g>
          </g>
        </svg>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.pfd-bar {
  position: fixed;
  top: 68px;
  left: var(--lane-left);
  right: var(--lane-right);
  z-index: 21;
  padding: 6px 12px 5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pfd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11px;
  color: var(--text-secondary);
}

.pfd-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pfd-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.leg {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.swatch {
  display: inline-block;
  width: 12px;
  height: 3px;
  border-radius: 2px;
}

.swatch.gold {
  background: var(--flow-gold);
}
.swatch.blue {
  background: var(--flow-blue);
}
.swatch.vacuum {
  background: var(--flow-vacuum);
}
.swatch.amber {
  background: var(--flow-amber);
}

.collapse-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: transform 140ms ease, background-color 140ms ease;
}

.collapse-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.collapse-btn:active {
  transform: scale(0.96);
}

.svg-wrap {
  width: 100%;
  overflow-x: auto;
  scrollbar-width: thin;
}

.pfd-svg {
  display: block;
  width: 100%;
  min-width: 720px;
  height: auto;
  max-height: 112px;
  user-select: none;
}

.flow-group {
  cursor: pointer;
}

.flow-hit {
  stroke: transparent;
  stroke-width: 12;
}

.flow-line {
  transition: stroke-opacity 180ms ease;
}

.pfd-node {
  cursor: pointer;
}

.node-box {
  fill: var(--svg-node-fill);
  stroke: var(--svg-node-stroke);
  stroke-width: 1.4;
  transition: stroke 160ms ease, fill 160ms ease;
}

.pfd-node.core .node-box {
  fill: var(--svg-node-core-fill);
  stroke: var(--accent-blue-border);
  stroke-width: 1.7;
}

.pfd-node.hovered .node-box {
  stroke: var(--accent-cyan);
  fill: var(--svg-node-hover-fill);
}

.pfd-node.selected .node-box {
  stroke: var(--accent-cyan);
  stroke-width: 2.3;
  fill: var(--svg-node-selected-fill);
}

.pfd-node.warning .node-box {
  stroke: var(--accent-amber);
  fill: var(--svg-node-warn-fill);
}

.pfd-node.critical .node-box {
  stroke: var(--accent-red);
  stroke-width: 2.2;
  fill: var(--svg-node-crit-fill);
}

.node-code {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  fill: var(--svg-text-primary);
}

.node-name {
  font-size: 10.5px;
  font-weight: 600;
  fill: var(--svg-text-secondary);
}

.node-metric {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 9.8px;
  font-weight: 500;
  fill: var(--svg-text-metric);
}

.alarm-badge-txt {
  font-size: 9.5px;
  font-weight: 700;
  fill: #ffffff;
}

@media (max-width: 1024px) {
  .pfd-bar {
    left: 12px;
    right: 12px;
  }
  .leg {
    display: none;
  }
}
</style>
