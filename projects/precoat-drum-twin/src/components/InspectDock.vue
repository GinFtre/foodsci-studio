<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Box,
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Layers,
  Layers3,
  RotateCcw,
  ScanEye,
  Scissors,
  SlidersHorizontal,
} from 'lucide-vue-next'
import {
  CAMERA_PRESET_LIST,
  MATERIAL_LIST,
  type LayerVisibility,
  type MaterialId,
  type ViewMode,
} from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const emit = defineEmits<{
  (e: 'dock-expand-change', expanded: boolean): void
}>()

const store = usePlantStore()
const dockExpanded = ref(false)
const layerMenuOpen = ref(false)
const layerAnchorRef = ref<HTMLElement | null>(null)

const VIEW_MODES: ReadonlyArray<{
  id: ViewMode
  label: string
  icon: typeof Box
}> = [
  { id: 'assembled', label: '整机运行', icon: Box },
  { id: 'half-cut', label: '工程半剖', icon: Scissors },
  { id: 'full-cut', label: '深度全剖', icon: ScanEye },
  { id: 'exploded', label: '爆炸拆解', icon: Layers },
]

const LAYER_ITEMS: ReadonlyArray<{
  key: keyof LayerVisibility
  label: string
  hint: string
}> = [
  { key: 'shell', label: '外壳与视窗护罩', hint: '槽前壁 / 分离器壳 / 螺旋护罩' },
  { key: 'precoat', label: '50mm 硅藻土预涂层', hint: '暖砂色多孔助滤层' },
  { key: 'cake', label: '待滤原浆滤饼层', hint: '外侧哑光梅绛紫杂质层' },
  { key: 'piping', label: '6 色工艺管网', hint: '19 条工艺管路与法兰' },
  { key: 'flowParticles', label: '流体流向粒子', hint: '活跃管线动态流效指示' },
  { key: 'auxiliary', label: '辅助混合与供水单元', hint: '远右侧助剂罐与 1# 清水泵' },
]

const showExplodeSlider = computed(() => store.viewMode === 'exploded')
const showClipSlider = computed(() => store.viewMode === 'half-cut' || store.viewMode === 'full-cut')

const activeCameraLabel = computed(
  () => CAMERA_PRESET_LIST.find((p) => p.id === store.cameraPreset)?.label ?? '总览',
)

const activeMaterials = computed<Set<MaterialId>>(() => {
  const set = new Set<MaterialId>()
  const pipes = store.telemetry.activePipes
  for (const summary of Object.values(pipes)) {
    if (summary?.material) {
      set.add(summary.material)
    }
  }
  return set
})

const hiddenLayerCount = computed(() => {
  return LAYER_ITEMS.filter((item) => !store.layers[item.key]).length
})

function toggleDockExpanded(): void {
  dockExpanded.value = !dockExpanded.value
  emit('dock-expand-change', dockExpanded.value)
}

function onExplodeInput(e: Event): void {
  const val = Number((e.target as HTMLInputElement).value)
  store.setExplodeAmount(val / 100)
}

function onClipInput(e: Event): void {
  const val = Number((e.target as HTMLInputElement).value)
  store.setClipRatio(val / 100)
}

function onDocumentClick(event: MouseEvent): void {
  if (!layerMenuOpen.value) return
  const target = event.target as Node | null
  if (layerAnchorRef.value && target && !layerAnchorRef.value.contains(target)) {
    layerMenuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <section class="inspect-dock-wrap" aria-label="三维结构拆解与机位操作坞">
    <!-- Dynamic Expansion Strip: Explode or Dynamic Clipping Plane -->
    <Transition name="fade-up">
      <div v-if="showExplodeSlider || showClipSlider" class="dock-extension studio-surface">
        <template v-if="showExplodeSlider">
          <span class="ext-label">爆炸展开度</span>
          <input
            type="range"
            class="studio-range ext-slider"
            min="0"
            max="100"
            step="1"
            :value="Math.round(store.explodeAmount * 100)"
            aria-label="爆炸展开度"
            @input="onExplodeInput"
          />
          <span class="ext-value tabular-nums">{{ Math.round(store.explodeAmount * 100) }}%</span>
          <button
            type="button"
            class="ext-quick-btn"
            title="复位为推荐 85% 作品集爆炸间距"
            @click="store.setExplodeAmount(0.85)"
          >
            85%
          </button>
        </template>

        <template v-else-if="showClipSlider">
          <span class="ext-label">实时动态剖切面</span>
          <input
            type="range"
            class="studio-range ext-slider"
            min="0"
            max="100"
            step="1"
            :value="Math.round(store.clipRatio * 100)"
            aria-label="实时动态剖切面位置"
            @input="onClipInput"
          />
          <span class="ext-value tabular-nums">{{ Math.round(store.clipRatio * 100) }}%</span>
          <button
            v-if="store.clipRatio > 0"
            type="button"
            class="ext-quick-btn"
            title="归零剖切平面"
            @click="store.setClipRatio(0)"
          >
            <RotateCcw :size="11" />
          </button>
        </template>
      </div>
    </Transition>

    <!-- Secondary Expandable Drawer: 7 Camera Presets + 6-Color Material Flow Legend -->
    <Transition name="fade-up">
      <div v-if="dockExpanded" class="dock-secondary studio-surface">
        <div class="dock-row dock-row--cameras" aria-label="7 大精密机位快切">
          <span class="cam-icon-label" aria-hidden="true">
            <Camera :size="13" />
          </span>
          <div class="camera-pills">
            <button
              v-for="preset in CAMERA_PRESET_LIST"
              :key="preset.id"
              type="button"
              class="cam-pill touch-target"
              :class="{ 'is-active': store.cameraPreset === preset.id }"
              :title="preset.description"
              @click="store.requestCamera(preset.id)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <div class="dock-legend" aria-label="6 色物料流向图例">
          <span
            v-for="mat in MATERIAL_LIST"
            :key="mat.id"
            class="legend-item"
            :class="{ 'is-active': activeMaterials.has(mat.id) }"
            :title="activeMaterials.has(mat.id) ? `${mat.name}（当前活跃）：${mat.desc}` : `${mat.name}（当前关闭）：${mat.desc}`"
          >
            <span class="legend-swatch" :style="{ backgroundColor: mat.color }" />
            <span class="legend-text">{{ mat.shortName }}</span>
          </span>
        </div>
      </div>
    </Transition>

    <!-- Primary Single-Row Compact Floating Dock -->
    <div class="inspect-dock studio-surface">
      <div class="dock-row dock-row--modes">
        <div class="mode-group" role="tablist" aria-label="4 大结构形态">
          <button
            v-for="m in VIEW_MODES"
            :key="m.id"
            type="button"
            role="tab"
            class="mode-btn touch-target"
            :aria-selected="store.viewMode === m.id"
            :class="{ 'is-active': store.viewMode === m.id }"
            @click="store.setViewMode(m.id)"
          >
            <component :is="m.icon" :size="14" :stroke-width="2" />
            <span>{{ m.label }}</span>
          </button>
        </div>

        <div class="dock-actions">
          <button
            type="button"
            class="studio-btn cam-toggle-btn"
            :class="{ 'studio-btn--soft': dockExpanded }"
            :aria-expanded="dockExpanded"
            title="展开或收起 7 大精密机位与 6 色流向图例"
            @click="toggleDockExpanded"
          >
            <Camera :size="13" />
            <span class="cam-toggle-label">{{ activeCameraLabel }}</span>
            <ChevronDown v-if="dockExpanded" :size="13" />
            <ChevronUp v-else :size="13" />
          </button>

          <div ref="layerAnchorRef" class="layer-anchor">
            <button
              type="button"
              class="studio-btn layer-trigger"
              :class="{ 'studio-btn--soft': layerMenuOpen || hiddenLayerCount > 0 }"
              :aria-expanded="layerMenuOpen"
              title="精细图层显示与隐藏开关"
              @click.stop="layerMenuOpen = !layerMenuOpen"
            >
              <SlidersHorizontal :size="13" />
              <span>图层</span>
              <span v-if="hiddenLayerCount > 0" class="layer-badge tabular-nums">
                -{{ hiddenLayerCount }}
              </span>
            </button>

            <Transition name="fade-up">
              <div v-if="layerMenuOpen" class="layer-popover studio-surface" @click.stop>
                <div class="layer-popover__head">
                  <span class="layer-popover__title">
                    <Layers3 :size="13" />
                    三维图层控制
                  </span>
                  <button
                    type="button"
                    class="layer-reset"
                    @click="store.resetLayers()"
                  >
                    全部显示
                  </button>
                </div>
                <div class="layer-list">
                  <button
                    v-for="item in LAYER_ITEMS"
                    :key="item.key"
                    type="button"
                    class="layer-item touch-target"
                    :class="{ 'is-off': !store.layers[item.key] }"
                    @click="store.toggleLayer(item.key)"
                  >
                    <span class="layer-item__text">
                      <span class="layer-item__name">{{ item.label }}</span>
                      <span class="layer-item__hint">{{ item.hint }}</span>
                    </span>
                    <span class="layer-item__state">
                      <Eye v-if="store.layers[item.key]" :size="14" />
                      <EyeOff v-else :size="14" />
                    </span>
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.inspect-dock-wrap {
  position: fixed;
  left: 50%;
  bottom: 12px;
  transform: translateX(-50%);
  z-index: 25;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  max-width: calc(100vw - 24px);
  pointer-events: none;
}

.dock-extension,
.dock-secondary,
.inspect-dock {
  pointer-events: auto;
}

.dock-extension {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 14px;
  border-radius: var(--radius-pill);
  box-shadow: var(--shadow-dock);
  min-width: 300px;
  max-width: 420px;
}

.ext-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
  white-space: nowrap;
}

.ext-slider {
  flex: 1;
  min-width: 130px;
}

.ext-value {
  min-width: 36px;
  text-align: right;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent-primary);
}

.ext-quick-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-pill);
  background-color: var(--bg-panel-subtle);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 140ms var(--ease-studio),
    background-color 150ms ease,
    color 150ms ease;
}

.ext-quick-btn:hover {
  background-color: var(--accent-primary-soft);
  color: var(--accent-primary);
}

.ext-quick-btn:active {
  transform: scale(0.95);
}

.dock-secondary {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px 12px 7px;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-dock);
  width: max-content;
  max-width: 100%;
}

.inspect-dock {
  display: flex;
  align-items: center;
  padding: 6px 8px;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-dock);
  width: max-content;
  max-width: 100%;
}

.dock-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dock-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mode-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-muted);
  border: 1px solid var(--border-hairline);
}

.mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 140ms var(--ease-studio),
    background-color 160ms ease,
    color 160ms ease;
}

.mode-btn:hover {
  color: var(--text-primary);
  background-color: var(--bg-hover);
}

.mode-btn:active {
  transform: scale(0.97);
}

.mode-btn.is-active {
  background-color: var(--accent-primary);
  color: var(--text-inverse);
}

.cam-toggle-btn {
  height: 32px;
  padding: 0 9px;
}

.cam-toggle-label {
  max-width: 78px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.layer-anchor {
  position: relative;
}

.layer-trigger {
  height: 32px;
  padding: 0 9px;
}

.layer-badge {
  font-size: 10.5px;
  font-weight: 700;
}

.layer-popover {
  position: absolute;
  right: 0;
  bottom: calc(100% + 10px);
  width: 248px;
  padding: 10px;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  z-index: 40;
}

.layer-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-hairline);
}

.layer-popover__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.layer-reset {
  border: none;
  background: transparent;
  color: var(--accent-primary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.layer-reset:hover {
  text-decoration: underline;
}

.layer-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.layer-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-sm);
  background-color: var(--bg-panel-subtle);
  text-align: left;
  cursor: pointer;
  transition:
    transform 140ms var(--ease-studio),
    opacity 160ms ease,
    background-color 150ms ease,
    border-color 150ms ease;
}

.layer-item:hover {
  background-color: var(--bg-hover);
}

.layer-item:active {
  transform: scale(0.98);
}

.layer-item.is-off {
  opacity: 0.55;
}

.layer-item__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.layer-item__name {
  font-size: 12px;
  font-weight: 550;
  color: var(--text-primary);
}

.layer-item__hint {
  font-size: 10.5px;
  color: var(--text-muted);
}

.layer-item__state {
  color: var(--accent-primary);
  flex-shrink: 0;
}

.layer-item.is-off .layer-item__state {
  color: var(--text-muted);
}

/* Camera Presets Row */
.dock-row--cameras {
  justify-content: flex-start;
  gap: 6px;
}

.cam-icon-label {
  display: inline-flex;
  align-items: center;
  color: var(--text-muted);
  flex-shrink: 0;
}

.camera-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.camera-pills::-webkit-scrollbar {
  display: none;
}

.cam-pill {
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-pill);
  background-color: var(--bg-panel-subtle);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 140ms var(--ease-studio),
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.cam-pill:hover {
  border-color: var(--border-strong);
  color: var(--text-primary);
  background-color: var(--bg-hover);
}

.cam-pill:active {
  transform: scale(0.96);
}

.cam-pill.is-active {
  background-color: var(--accent-primary-soft);
  border-color: var(--accent-primary);
  color: var(--accent-primary);
  font-weight: 600;
}

/* 6-Color Material Flow Legend Strip (Art-Director Spec: 0.55 opacity + line-through for inactive) */
.dock-legend {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 11px;
  padding-top: 6px;
  border-top: 1px solid var(--border-hairline);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text-secondary);
  opacity: 0.55;
  transition: opacity 180ms ease, color 180ms ease;
}

.legend-item .legend-text {
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.legend-item.is-active {
  opacity: 1;
  color: var(--text-primary);
  font-weight: 600;
}

.legend-item.is-active .legend-text {
  text-decoration: none;
}

.legend-swatch {
  width: 12px;
  height: 4px;
  border-radius: var(--radius-pill);
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .inspect-dock-wrap {
    bottom: 8px;
    width: calc(100vw - 16px);
  }

  .inspect-dock,
  .dock-secondary {
    width: 100%;
    padding: 6px 8px;
  }

  .dock-row--modes {
    flex-wrap: wrap;
    width: 100%;
  }

  .mode-group {
    flex: 1;
    overflow-x: auto;
  }

  .dock-legend {
    gap: 8px;
    justify-content: flex-start;
  }
}
</style>
