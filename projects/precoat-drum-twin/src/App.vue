<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertCircle, AlertTriangle, Crosshair, Loader2, ShieldAlert, X } from 'lucide-vue-next'
import CorrectionsModal from '@/components/CorrectionsModal.vue'
import InspectDock from '@/components/InspectDock.vue'
import StructureDrawer from '@/components/StructureDrawer.vue'
import TelemetryPanel from '@/components/TelemetryPanel.vue'
import TopBar from '@/components/TopBar.vue'
import { TECH_BARRIERS } from '@/core/tags'
import {
  SceneManager,
  type ModelLoadState,
  type PickedPartInfo,
} from '@/scene/SceneManager'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()
const viewportRef = ref<HTMLElement | null>(null)
const modelLoadState = ref<ModelLoadState>({ status: 'loading', progress: 0 })
const hoveredInfo = ref<PickedPartInfo | null>(null)
const dockExpanded = ref(false)

let sceneManager: SceneManager | null = null
let initialBarrierApplied = false

const showVacuumBanner = computed(
  () => store.vacuumDropFault || store.telemetry.interlocks.precoatCollapseRisk,
)

const viewportInsets = computed(() => {
  const isCompactScreen = typeof window !== 'undefined' && window.innerWidth <= 900
  if (isCompactScreen) {
    return { top: 52, right: 0, bottom: 64, left: 0 }
  }
  const hasSliderStrip = store.viewMode !== 'assembled'
  const bottomHeight = 58 + (dockExpanded.value ? 72 : 0) + (hasSliderStrip ? 42 : 0)
  return {
    top: 52,
    right: store.rightPanelOpen ? 276 : 0,
    bottom: bottomHeight,
    left: store.leftPanelOpen ? 276 : 0,
  }
})

function syncViewportInsets(): void {
  const mgr = sceneManager as (SceneManager & {
    setViewportInsets?: (insets: { top: number; right: number; bottom: number; left: number }) => void
  }) | null
  mgr?.setViewportInsets?.(viewportInsets.value)
}

function onDockExpandChange(expanded: boolean): void {
  dockExpanded.value = expanded
}

function applyExtraUrlParams(): void {
  if (typeof window === 'undefined' || !window.location.search) return
  const params = new URLSearchParams(window.location.search)
  const barrierParam = params.get('barrier')
  if (barrierParam && !store.activeBarrierId) {
    const byCode = TECH_BARRIERS.find(
      (b) => b.code.toLowerCase() === barrierParam.toLowerCase(),
    )
    if (byCode) {
      store.activateBarrier(byCode.id)
      // Re-apply explicit view/camera overrides if provided alongside barrier code
      const view = params.get('view')
      if (view === 'assembled' || view === 'half-cut' || view === 'full-cut' || view === 'exploded') {
        store.setViewMode(view)
      }
      const camera = params.get('camera')
      if (
        camera === 'overview' ||
        camera === 'drum-core' ||
        camera === 'valve-head' ||
        camera === 'drum-cutaway' ||
        camera === 'scraper-cut' ||
        camera === 'trough-rake' ||
        camera === 'vacuum-sep'
      ) {
        store.requestCamera(camera)
      }
    }
  }
}

function syncSceneWithStore(instant = false): void {
  if (!sceneManager) return
  syncViewportInsets()
  sceneManager.setTheme(store.themeMode)
  sceneManager.setViewMode(store.viewMode)
  sceneManager.setExplodeAmount(store.explodeAmount, instant)
  sceneManager.setClipRatio(store.clipRatio)
  sceneManager.setLayers(store.layers)
  sceneManager.setPaused(!store.simRunning)
  sceneManager.updateTelemetry(store.telemetry)

  if (store.activeBarrierId) {
    sceneManager.focusBarrier(store.activeBarrierId, {
      viewMode: store.viewMode,
      cameraPreset: store.cameraPreset,
      instant,
    })
  } else {
    sceneManager.focusBarrier(null)
    sceneManager.selectPart(store.selectedPartId, false, instant)
    sceneManager.setHighlightedParts(store.highlightedPartIds)
    if (instant) {
      sceneManager.goToCamera(store.cameraPreset, true)
    }
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (store.correctionsModalOpen) {
    store.setCorrectionsModalOpen(false)
    return
  }
  if (store.activeBarrierId) {
    store.activateBarrier(null)
    return
  }
  if (store.selectedPartId) {
    store.selectPart(null)
  }
}

onMounted(() => {
  store.init()
  store.applyUrlParams()
  applyExtraUrlParams()

  if (viewportRef.value) {
    sceneManager = new SceneManager(
      viewportRef.value,
      {
        onSelectPart: (partId) => {
          if (partId) {
            store.selectPart(partId, { focusCamera: false })
          } else {
            store.selectPart(null)
          }
        },
        onHoverPart: (partId, info) => {
          store.setHoveredPart(partId)
          hoveredInfo.value = info
        },
        onModelLoadState: (state) => {
          modelLoadState.value = state
          if (state.status === 'ready') {
            syncSceneWithStore(!initialBarrierApplied)
            initialBarrierApplied = true
          }
        },
      },
      {
        glbUrl: './models/precoat_drum_filter.glb',
        dracoPath: './draco/gltf/',
        initialTheme: store.themeMode,
        initialViewMode: store.viewMode,
        initialCamera: store.cameraPreset,
      },
    )

    syncSceneWithStore(true)
  }

  window.addEventListener('keydown', onKeyDown)
})

watch(
  () => store.telemetry,
  (frame) => {
    sceneManager?.updateTelemetry(frame)
  },
)

watch(
  () => store.themeMode,
  (mode) => {
    sceneManager?.setTheme(mode)
  },
)

watch(
  () => store.viewMode,
  (mode) => {
    sceneManager?.setViewMode(mode)
  },
)

watch(
  () => store.explodeAmount,
  (amount) => {
    sceneManager?.setExplodeAmount(amount)
  },
)

watch(
  () => store.clipRatio,
  (ratio) => {
    sceneManager?.setClipRatio(ratio)
  },
)

watch(
  () => store.layers,
  (layers) => {
    sceneManager?.setLayers(layers)
  },
  { deep: true },
)

watch(
  () => store.simRunning,
  (running) => {
    sceneManager?.setPaused(!running)
  },
)

watch(
  () => store.cameraRequestSeq,
  () => {
    sceneManager?.goToCamera(store.cameraPreset, false)
  },
)

watch(
  () => store.selectedPartId,
  (partId) => {
    if (!store.activeBarrierId) {
      sceneManager?.selectPart(partId, false, false)
      sceneManager?.setHighlightedParts(store.highlightedPartIds)
    }
  },
)

watch(
  () => store.activeBarrierId,
  (barrierId) => {
    if (barrierId) {
      sceneManager?.focusBarrier(barrierId, {
        viewMode: store.viewMode,
        cameraPreset: store.cameraPreset,
        instant: false,
      })
    } else {
      sceneManager?.focusBarrier(null)
      sceneManager?.setHighlightedParts(store.highlightedPartIds)
    }
  },
)

watch(
  viewportInsets,
  () => {
    syncViewportInsets()
  },
  { deep: true },
)

watch(
  () => store.highlightedPartIds,
  (ids) => {
    sceneManager?.setHighlightedParts(ids)
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  sceneManager?.dispose()
  sceneManager = null
  store.dispose()
})
</script>

<template>
  <div
    class="twin-app"
    :data-model-status="modelLoadState.status"
    :data-view-mode="store.viewMode"
    :data-stage="store.stageId"
  >
    <!-- Full-Bleed 3D WebGL Viewport (85%+ visual breathing room) -->
    <main
      ref="viewportRef"
      class="viewport-stage"
      aria-label="硅藻土预涂式转鼓真空过滤机 3D 交互视口"
    />

    <!-- Top Compact 52px Navigation Bar -->
    <TopBar />

    <!-- Top-Center Contextual Status Banners (Vacuum Alert / Active Barrier / Hover Pill) -->
    <div class="hud-top-stack">
      <Transition name="fade-up">
        <div
          v-if="showVacuumBanner"
          class="status-banner status-banner--danger studio-surface"
          role="alert"
        >
          <AlertTriangle :size="14" />
          <span>真空掉压联锁告警（PI-01 {{ store.telemetry.tags['PI-01'].toFixed(1) }} kPa）：50mm 湿硅藻土预涂层存在垮塌风险！</span>
          <button
            v-if="store.vacuumDropFault"
            type="button"
            class="banner-action"
            @click="store.setVacuumDropFault(false)"
          >
            恢复真空
          </button>
        </div>
      </Transition>

      <Transition name="fade-up">
        <div
          v-if="store.activeBarrier && !showVacuumBanner"
          class="status-banner status-banner--barrier studio-surface"
        >
          <ShieldAlert :size="14" />
          <span class="banner-code tabular-nums">{{ store.activeBarrier.code }}</span>
          <span class="banner-text">{{ store.activeBarrier.title }}</span>
          <button
            type="button"
            class="banner-close"
            aria-label="退出壁垒聚焦"
            @click="store.activateBarrier(null)"
          >
            <X :size="13" />
          </button>
        </div>
      </Transition>

      <Transition name="fade-up">
        <div
          v-if="hoveredInfo && !showVacuumBanner && !store.activeBarrier"
          class="hover-pill studio-surface"
        >
          <Crosshair :size="12" class="hover-pill__icon" />
          <span class="hover-pill__name">{{ hoveredInfo.partName }}</span>
          <span class="hover-pill__hint">点击查看结构详解</span>
        </div>
      </Transition>
    </div>

    <!-- Model Loading / Error Indicator -->
    <Transition name="modal-fade">
      <div v-if="modelLoadState.status === 'loading'" class="loader-pill studio-surface">
        <Loader2 :size="15" class="loader-spin" />
        <span>正在加载精密 3D 机械模型</span>
        <span class="tabular-nums loader-pct">{{ Math.round(modelLoadState.progress * 100) }}%</span>
      </div>
      <div v-else-if="modelLoadState.status === 'error'" class="loader-pill loader-pill--err studio-surface">
        <AlertCircle :size="15" />
        <span>模型加载异常：{{ modelLoadState.errorMessage || '请检查 GLB 资源' }}</span>
      </div>
    </Transition>

    <!-- Left 300px Collapsible Structure & Barriers Drawer -->
    <StructureDrawer />

    <!-- Right 300px Collapsible Telemetry & Control Drawer -->
    <TelemetryPanel />

    <!-- Bottom Centered Floating Inspection & Camera Dock -->
    <InspectDock @dock-expand-change="onDockExpandChange" />

    <!-- 5 Engineering Drawing Corrections Modal -->
    <CorrectionsModal />
  </div>
</template>

<style scoped>
.twin-app {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: var(--bg-canvas);
}

.viewport-stage {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
}

.hud-top-stack {
  position: fixed;
  top: calc(var(--topbar-height) + 12px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 22;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  pointer-events: none;
  max-width: min(640px, calc(100vw - 24px));
}

.status-banner,
.hover-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 550;
  box-shadow: var(--shadow-dock);
}

.status-banner--danger {
  background-color: var(--accent-danger-soft);
  border-color: var(--accent-danger);
  color: var(--accent-danger);
}

.status-banner--barrier {
  border-color: var(--accent-danger-border);
  color: var(--text-primary);
}

.banner-code {
  padding: 1px 6px;
  border-radius: 4px;
  background-color: var(--accent-danger);
  color: var(--text-inverse);
  font-size: 10.5px;
  font-weight: 700;
}

.banner-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 400px;
}

.banner-action {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--accent-danger);
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger);
  color: var(--text-inverse);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.banner-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.banner-close:hover {
  background-color: var(--bg-hover);
  color: var(--text-primary);
}

.hover-pill {
  padding: 5px 11px;
  font-size: 11.5px;
}

.hover-pill__icon {
  color: var(--accent-primary);
}

.hover-pill__name {
  font-weight: 600;
  color: var(--text-primary);
}

.hover-pill__hint {
  color: var(--text-muted);
  font-size: 11px;
}

.loader-pill {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 40;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-radius: var(--radius-pill);
  font-size: 12.5px;
  font-weight: 550;
  box-shadow: var(--shadow-popover);
}

.loader-pill--err {
  border-color: var(--accent-danger);
  color: var(--accent-danger);
}

.loader-pct {
  color: var(--accent-primary);
  font-weight: 700;
}

.loader-spin {
  color: var(--accent-primary);
  animation: studio-spin 900ms linear infinite;
}

@keyframes studio-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .hud-top-stack {
    top: 106px;
  }

  .banner-text {
    max-width: 220px;
  }
}
</style>
