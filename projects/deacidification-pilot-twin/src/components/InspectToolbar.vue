<script setup lang="ts">
import {
  Box,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  Crosshair,
  Droplets,
  Layers,
  Maximize2,
  RotateCcw,
  Route,
  Scissors,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type {
  CameraPose,
  FlowHighlightMode,
  LiquidDisplayMode,
  SemanticLayerKey,
  ViewMode,
} from '@/scene/types'
import { usePlantStore } from '@/stores/plantStore'

const props = withDefaults(
  defineProps<{
    captureCameraPose?: () => CameraPose | null
  }>(),
  {
    captureCameraPose: undefined,
  },
)

const emit = defineEmits<{
  (e: 'viewModeChange', mode: ViewMode): void
  (e: 'escPop'): void
}>()

const store = usePlantStore()
// 默认折叠为极简微胶囊，把 3D 展台视野最大化
const collapsed = ref(true)
const layerMenuOpen = ref(false)

const viewModes: { key: ViewMode; label: string; title: string }[] = [
  { key: 'overview', label: '总览', title: '全厂 8 台设备完整实体展示' },
  { key: 'solo', label: '单机隔离', title: '聚焦当前选中设备，其余设备淡出退让' },
  { key: 'cutaway120', label: '120° 半剖', title: '平滑隐藏前向 120° 外壳与夹套并切液相半透' },
  { key: 'explode', label: '爆炸拆解', title: 'R-201 顶盖与三电机上提 0.80m，前壳错峰外移分离' },
]

const toggleableLayers: { key: Exclude<SemanticLayerKey, 'liquid'>; label: string; hint: string }[] = [
  { key: 'shell', label: '设备外壳', hint: '筒体、封头、可拆半壳（不影响三电机）' },
  { key: 'jacket', label: '加热夹套', hint: '外夹套与紫铜盘管伴热结构' },
  { key: 'internals', label: '轴系与内件', hint: '三电机桨叶、双侧定转子、挡板、抽油管' },
  { key: 'instruments', label: '探头与微屏', hint: '在线探头、PSV-01、3D 现场微屏与铭牌' },
  { key: 'pipes', label: '管网与光流', hint: '9 路工艺管、三通阀门与发光流珠脉冲' },
]

const liquidModes: { key: LiquidDisplayMode; label: string }[] = [
  { key: 'solid', label: '实体' },
  { key: 'translucent', label: '半透' },
  { key: 'hidden', label: '隐藏' },
]

const flowModes: { key: FlowHighlightMode; label: string }[] = [
  { key: 'selected', label: '光流:选中' },
  { key: 'all', label: '光流:全亮' },
  { key: 'off', label: '光流:关' },
]

const flowLabel = computed(
  () => flowModes.find((m) => m.key === store.flowHighlightMode)?.label ?? '光流:选中',
)

const activeViewLabel = computed(
  () => viewModes.find((m) => m.key === store.viewMode)?.label ?? '总览',
)

const explodePercent = computed(() => Math.round(store.explodeAmount * 100))

// 关键 UX 修复：当底部 TagInspector 显示时，将 InspectToolbar 平滑停靠至左上（顶栏/PFD 下方），在 1440×900 下实现与底部点位卡零横向/纵向重叠
const dockAtTop = computed(() => Boolean(store.selectedEquipment || store.selectedPart))

const dockStyle = computed(() => {
  const left = store.showLeftPanel ? '318px' : '16px'
  if (dockAtTop.value) {
    const top = store.pfdExpanded ? '214px' : '70px'
    return { left, top, bottom: 'auto' }
  }
  return { left, top: 'auto', bottom: '16px' }
})

function onSelectViewMode(mode: ViewMode): void {
  if (store.tourActive) store.setTourActive(false)
  const pose = props.captureCameraPose?.() ?? null
  store.setViewMode(mode, pose, { keepSelectionUntouched: mode !== 'solo' })
  emit('viewModeChange', mode)
}

function onExplodeSlider(event: Event): void {
  if (store.tourActive) store.setTourActive(false)
  const pct = Number((event.target as HTMLInputElement).value)
  store.setExplodeAmount(pct / 100)
}

function cycleFlowHighlight(): void {
  const idx = flowModes.findIndex((m) => m.key === store.flowHighlightMode)
  const next = flowModes[(idx + 1) % flowModes.length]
  store.setFlowHighlightMode(next.key)
}

function onEscClick(): void {
  emit('escPop')
}
</script>

<template>
  <div
    class="inspect-dock"
    :class="{ 'dock-top': dockAtTop }"
    :style="dockStyle"
    role="toolbar"
    aria-label="模型拆解与图层控制"
  >
    <div class="dock-bar hud-pill" :class="{ expanded: !collapsed }">
      <button
        class="dock-btn compact"
        :class="{ active: !collapsed || store.viewMode !== 'overview' || store.hiddenLayerCount > 0 }"
        :title="collapsed ? '展开拆解与 6 类图层工具条' : '收起工具条'"
        @click="collapsed = !collapsed"
      >
        <Layers :size="14" />
        <span v-if="collapsed">
          拆解与图层
          <em v-if="store.viewMode !== 'overview'" class="mode-tag">{{ activeViewLabel }}</em>
        </span>
        <span v-if="collapsed && store.hiddenLayerCount > 0" class="count-badge">
          {{ store.hiddenLayerCount }}
        </span>
        <ChevronUp v-if="collapsed && !dockAtTop" :size="13" />
        <ChevronDown v-else-if="collapsed && dockAtTop" :size="13" />
        <ChevronDown v-else-if="!dockAtTop" :size="13" />
        <ChevronUp v-else :size="13" />
      </button>

      <template v-if="!collapsed">
        <div class="seg-group" role="group" aria-label="视图拆解模式">
          <button
            v-for="m in viewModes"
            :key="m.key"
            class="seg-btn"
            :class="{ active: store.viewMode === m.key }"
            :title="m.title"
            @click="onSelectViewMode(m.key)"
          >
            <Box v-if="m.key === 'overview'" :size="13" />
            <Crosshair v-else-if="m.key === 'solo'" :size="13" />
            <Scissors v-else-if="m.key === 'cutaway120'" :size="13" />
            <Maximize2 v-else :size="13" />
            <span>{{ m.label }}</span>
          </button>
        </div>

        <div v-if="store.viewMode === 'explode'" class="explode-slider">
          <span class="explode-lbl">{{ explodePercent }}%</span>
          <input
            type="range"
            min="0"
            max="100"
            step="2"
            :value="explodePercent"
            aria-label="R-201 爆炸拆解程度"
            @input="onExplodeSlider"
          />
        </div>

        <div class="sep" />

        <div class="layer-anchor">
          <button
            class="dock-btn"
            :class="{ active: layerMenuOpen || store.hiddenLayerCount > 0 }"
            title="控制 6 类工艺语义图层可见性（隐藏壳体不抢点击）"
            @click="layerMenuOpen = !layerMenuOpen"
          >
            <Layers :size="14" />
            <span>图层</span>
            <span v-if="store.hiddenLayerCount > 0" class="count-badge">
              {{ store.hiddenLayerCount }}
            </span>
          </button>

          <Transition name="toolbar-drop">
            <div v-if="layerMenuOpen" class="layer-popover panel-card" :class="{ downward: dockAtTop }">
              <div class="pop-head">
                <span>6 类工艺语义图层</span>
                <button class="reset-link" title="全部恢复默认显隐" @click="store.resetLayers()">
                  <RotateCcw :size="12" />
                  <span>重置</span>
                </button>
              </div>

              <label
                v-for="item in toggleableLayers"
                :key="item.key"
                class="layer-row"
                :title="item.hint"
              >
                <input
                  type="checkbox"
                  :checked="store.layers[item.key]"
                  @change="store.toggleLayer(item.key)"
                />
                <span class="layer-name">{{ item.label }}</span>
              </label>

              <div class="liquid-row">
                <div class="liquid-head">
                  <Droplets :size="13" />
                  <span>液相与分层</span>
                </div>
                <div class="liquid-seg">
                  <button
                    v-for="lm in liquidModes"
                    :key="lm.key"
                    class="mini-seg"
                    :class="{ active: store.layers.liquid === lm.key }"
                    @click="store.setLiquidMode(lm.key)"
                  >
                    {{ lm.label }}
                  </button>
                </div>
              </div>
            </div>
          </Transition>
        </div>

        <button
          class="dock-btn"
          :class="{ active: store.flowHighlightMode === 'all' }"
          title="切换管网定向光流高亮模式（仅选中 / 全亮 / 关）"
          @click="cycleFlowHighlight"
        >
          <Route :size="14" />
          <span>{{ flowLabel }}</span>
        </button>

        <button
          v-if="store.viewStateStack.length > 0 || store.viewMode !== 'overview' || store.tourActive"
          class="dock-btn esc-btn"
          title="按 Esc 逐层退出并还原进入前的图层状态"
          @click="onEscClick"
        >
          <CornerUpLeft :size="13" />
          <span>Esc 退回</span>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.inspect-dock {
  position: fixed;
  z-index: 22;
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease;
}

.dock-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  max-width: calc(100vw - 32px);
  flex-wrap: wrap;
}

.dock-bar.expanded {
  border-radius: 14px;
}

.mode-tag {
  font-style: normal;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-blue);
  color: #ffffff;
  font-size: 10.5px;
  margin-left: 2px;
}

.seg-group {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  gap: 2px;
}

.seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 0 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 140ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease,
    color 150ms ease;
}

.seg-btn:hover {
  color: var(--text-primary);
}

.seg-btn:active {
  transform: scale(0.96);
}

.seg-btn.active {
  background: var(--accent-blue);
  color: #ffffff;
}

.explode-slider {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  width: 132px;
}

.explode-lbl {
  font-size: 11px;
  font-weight: 600;
  color: var(--accent-cyan);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.sep {
  width: 1px;
  height: 18px;
  background: var(--border-subtle);
}

.dock-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-surface-solid);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 140ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.dock-btn:hover {
  background: var(--bg-hover);
  border-color: var(--border-strong);
}

.dock-btn:active {
  transform: scale(0.96);
}

.dock-btn.active {
  background: var(--accent-blue-soft);
  border-color: var(--accent-blue-border);
  color: var(--accent-cyan);
}

.dock-btn.compact {
  padding: 0 11px;
}

.esc-btn {
  background: var(--bg-muted);
  color: var(--text-secondary);
}

.count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent-blue);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
}

.layer-anchor {
  position: relative;
}

.layer-popover {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 0;
  width: 236px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  z-index: 26;
}

.layer-popover.downward {
  bottom: auto;
  top: calc(100% + 10px);
}

.pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border-subtle);
}

.reset-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: none;
  background: transparent;
  color: var(--accent-cyan);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.reset-link:hover {
  text-decoration: underline;
}

.layer-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-primary);
  cursor: pointer;
  user-select: none;
  min-height: 24px;
}

.layer-row input[type='checkbox'] {
  width: 15px;
  height: 15px;
  accent-color: var(--accent-cyan);
  cursor: pointer;
}

.liquid-row {
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.liquid-head {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}

.liquid-seg {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.mini-seg {
  min-height: 26px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: transform 140ms ease, background-color 140ms ease, color 140ms ease;
}

.mini-seg:active {
  transform: scale(0.96);
}

.mini-seg.active {
  background: var(--accent-blue);
  border-color: var(--accent-blue);
  color: #ffffff;
}

@media (max-width: 900px) {
  .inspect-dock {
    left: 12px !important;
  }
  .seg-btn,
  .dock-btn {
    min-height: 44px;
  }
  .mini-seg {
    min-height: 36px;
  }
}
</style>
