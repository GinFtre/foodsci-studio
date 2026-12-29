<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ControlPanel from '@/components/ControlPanel.vue'
import InspectToolbar from '@/components/InspectToolbar.vue'
import PfdNavBar from '@/components/PfdNavBar.vue'
import PlaybackBar from '@/components/PlaybackBar.vue'
import PreviewModal from '@/components/PreviewModal.vue'
import TagInspector from '@/components/TagInspector.vue'
import TelemetryPanel from '@/components/TelemetryPanel.vue'
import TopBar from '@/components/TopBar.vue'
import type { EquipmentId } from '@/core/tags'
import { SceneManager } from '@/scene/SceneManager'
import type { CameraPose, CameraPresetKey, FlowKey, ViewMode } from '@/scene/types'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()
const viewportRef = ref<HTMLElement | null>(null)

let sceneManager: SceneManager | null = null
let perfTimerId: number | null = null
let suppressNextViewFocus = false

function captureCameraPose(): CameraPose | null {
  return sceneManager?.getCameraPose() ?? null
}

function onCameraPreset(preset: CameraPresetKey): void {
  if (store.tourActive) {
    store.setTourActive(false)
  }
  store.setActivePreset(preset)
  sceneManager?.setCameraPreset(preset)
}

function onFocusEquipment(equipmentId: EquipmentId, preset: CameraPresetKey): void {
  if (store.tourActive) {
    store.setTourActive(false)
  }
  store.setActivePreset(preset)
  sceneManager?.focusEquipment(equipmentId, preset)
}

function onSelectFlow(_flowKey: FlowKey): void {
  // Store updates selectedFlowKey & flowHighlightMode; watcher syncs PipeNetwork
}

function onViewModeChange(_mode: ViewMode): void {
  // Store pushes viewStateStack & updates viewMode; watcher syncs SceneManager
}

function onToggleTour(): void {
  // Store toggles tourActive & hides HUD drawers; watcher syncs SceneManager
}

function handleEscPop(): void {
  suppressNextViewFocus = true
  const res = store.popEscLayer()
  if (res.action === 'stopped-tour') {
    sceneManager?.setTourActive(false)
  } else if (res.action === 'closed-modal' || res.action === 'exited-playback') {
    // Store already updated modal / playback state; watchers sync 3D snapshot & pause state
  } else if (res.restorePose) {
    sceneManager?.restoreCameraPose(res.restorePose, res.restorePreset)
  } else if (res.restorePreset) {
    sceneManager?.setCameraPreset(res.restorePreset)
  }
  void nextTick(() => {
    suppressNextViewFocus = false
  })
}

function isEditableFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const inputType = (target as HTMLInputElement).type
    return inputType !== 'range' && inputType !== 'checkbox' && inputType !== 'button'
  }
  return false
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (isEditableFocus(event.target)) return
  event.preventDefault()
  handleEscPop()
}

onMounted(() => {
  store.init()

  if (viewportRef.value) {
    sceneManager = new SceneManager(
      viewportRef.value,
      {
        onSelectEquipment: (id) => store.selectEquipment(id),
        onSelectPart: (part) => {
          if (part) {
            store.selectPart(part)
          } else {
            store.selectPart(null)
          }
        },
        onHoverEquipment: (id) => store.setHoveredEquipment(id),
        onModelLoadState: (state) => store.setModelLoadState(state),
        onTourStoppedByUser: () => {
          if (store.tourActive) {
            store.setTourActive(false)
          }
        },
        onContextState: (state) => store.setWebglContextState(state),
      },
      {
        initialTheme: store.themeMode,
      },
    )

    if (store.snapshot) sceneManager.updateSnapshot(store.snapshot)
    sceneManager.setConnectionState(
      store.dataSourceMode === 'simulator' || store.connectionStatus === 'connected',
    )
    sceneManager.setSimPaused(store.simPaused || store.isPlaybackActive)
    sceneManager.setSelectedEquipment(store.selectedEquipmentId)
    sceneManager.setLayers(store.layers)
    sceneManager.setFlowHighlight(store.flowHighlightMode, store.selectedFlowKey)
    sceneManager.setViewMode(store.viewMode, false)
    sceneManager.setExplodeAmount(store.explodeAmount)
    if (store.tourActive) {
      sceneManager.setTourActive(true)
    }

    // Periodic R06 performance metrics bridge for Debug mode HUD
    perfTimerId = window.setInterval(() => {
      if (sceneManager) {
        store.setPerfStats(sceneManager.getPerfStats())
      }
    }, 500)
  }

  window.addEventListener('keydown', onKeyDown)
})

watch(
  () => store.snapshot,
  (snap) => {
    if (snap) sceneManager?.updateSnapshot(snap)
  },
)

watch(
  () => store.themeMode,
  (mode) => {
    sceneManager?.setThemeMode(mode)
  },
)

watch(
  () => store.tourActive,
  (active) => {
    sceneManager?.setTourActive(active, () => {
      if (store.tourActive) {
        store.setTourActive(false)
      }
    })
  },
)

watch(
  () => [store.dataSourceMode, store.connectionStatus] as const,
  ([mode, status]) => {
    sceneManager?.setConnectionState(mode === 'simulator' || status === 'connected')
  },
)

watch(
  () => [store.simPaused, store.isPlaybackActive] as const,
  ([paused, inPlayback]) => {
    sceneManager?.setSimPaused(paused || inPlayback)
  },
)

watch(
  () => store.selectedEquipmentId,
  (id) => {
    sceneManager?.setSelectedEquipment(id)
  },
)

watch(
  () => [store.flowHighlightMode, store.selectedEquipmentId, store.selectedFlowKey] as const,
  ([mode, _eqId, flowKey]) => {
    sceneManager?.setFlowHighlight(mode, flowKey)
  },
)

watch(
  () => store.viewMode,
  (mode) => {
    sceneManager?.setViewMode(mode, !suppressNextViewFocus)
  },
)

watch(
  () => store.explodeAmount,
  (amount) => {
    sceneManager?.setExplodeAmount(amount)
  },
)

watch(
  () => store.layers,
  (layers) => {
    sceneManager?.setLayers(layers)
  },
  { deep: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (perfTimerId !== null) {
    window.clearInterval(perfTimerId)
    perfTimerId = null
  }
  sceneManager?.dispose()
  sceneManager = null
  store.dispose()
})
</script>

<template>
  <main class="shell">
    <div ref="viewportRef" class="viewport" aria-label="100 L 界面强化脱酸中试装置 3D 场景" />

    <div
      v-if="store.webglContextState.lost"
      class="webgl-lost-banner"
      role="alert"
    >
      {{ store.webglContextState.reason || 'WebGL 渲染上下文丢失，正在等待自动恢复...' }}
    </div>

    <TopBar
      :show-left="store.showLeftPanel"
      :show-right="store.showRightPanel"
      @preset="onCameraPreset"
      @toggle-left="store.toggleLeftPanel()"
      @toggle-right="store.toggleRightPanel()"
      @toggle-tour="onToggleTour"
      @view-mode-change="onViewModeChange"
    />

    <PfdNavBar
      :show-left="store.showLeftPanel"
      :show-right="store.showRightPanel"
      @focus-equipment="onFocusEquipment"
      @select-flow="onSelectFlow"
    />

    <InspectToolbar
      :capture-camera-pose="captureCameraPose"
      @view-mode-change="onViewModeChange"
      @esc-pop="handleEscPop"
    />

    <Transition name="slide-left">
      <ControlPanel v-if="store.showLeftPanel" @close="store.setShowLeftPanel(false)" />
    </Transition>

    <Transition name="slide-right">
      <TelemetryPanel v-if="store.showRightPanel" @close="store.setShowRightPanel(false)" />
    </Transition>

    <PlaybackBar />

    <TagInspector @focus="onCameraPreset" @focus-equipment="onFocusEquipment" />

    <PreviewModal />
  </main>
</template>

<style scoped>
.shell {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}

.viewport {
  position: absolute;
  inset: 0;
}

.webgl-lost-banner {
  position: fixed;
  top: 74px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  padding: 8px 16px;
  border-radius: 999px;
  background: rgba(127, 29, 29, 0.94);
  border: 1px solid rgba(248, 113, 113, 0.65);
  color: #fef2f2;
  font-size: 12.5px;
  font-weight: 600;
}
</style>
