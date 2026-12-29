<script setup lang="ts">
import {
  Activity,
  AlertTriangle,
  Bookmark,
  Camera,
  Download,
  Film,
  GitBranch,
  History,
  LineChart,
  Maximize2,
  Moon,
  Pause,
  Play,
  Plug,
  RotateCcw,
  Save,
  Scissors,
  ShieldAlert,
  SlidersHorizontal,
  StepForward,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { SimSpeed } from '@/core/dataSource/DataSource'
import type { CameraPresetKey, ViewMode } from '@/scene/types'
import { usePlantStore, type UiMode } from '@/stores/plantStore'

const props = defineProps<{
  showLeft?: boolean
  showRight?: boolean
}>()

const emit = defineEmits<{
  (e: 'preset', key: CameraPresetKey): void
  (e: 'toggleLeft'): void
  (e: 'toggleRight'): void
  (e: 'toggleTour'): void
  (e: 'viewModeChange', mode: ViewMode): void
}>()

const store = usePlantStore()
const snapshotMenuOpen = ref(false)
const customSnapName = ref('')
const snapFileInputRef = ref<HTMLInputElement | null>(null)

const isLeftOpen = computed(() => props.showLeft ?? store.showLeftPanel)
const isRightOpen = computed(() => props.showRight ?? store.showRightPanel)

const presets: { key: CameraPresetKey; label: string }[] = [
  { key: 'overview', label: '全景' },
  { key: 'feed', label: '供料' },
  { key: 'reactor', label: '反应釜' },
  { key: 'settlers', label: '静置' },
  { key: 'recovery', label: '酶回收' },
  { key: 'finished', label: '成品' },
]

const uiModes: { key: UiMode; label: string }[] = [
  { key: 'showcase', label: '展示' },
  { key: 'operate', label: '运行' },
  { key: 'debug', label: '调试' },
]

const speeds: SimSpeed[] = [1, 5, 20]

const showFallbackBadge = computed(() => store.modelLoadState.source === 'procedural-fallback')

function onSelectPreset(key: CameraPresetKey): void {
  if (store.tourActive) {
    store.setTourActive(false)
  }
  store.setActivePreset(key)
  emit('preset', key)
}

function onSelectPresetChange(event: Event): void {
  const key = (event.target as HTMLSelectElement).value as CameraPresetKey
  onSelectPreset(key)
}

function onToggleCutaway(): void {
  if (store.tourActive) store.setTourActive(false)
  store.toggleCutaway()
  emit('viewModeChange', store.viewMode)
}

function onToggleExplode(): void {
  if (store.tourActive) store.setTourActive(false)
  const next: ViewMode = store.viewMode === 'explode' ? 'overview' : 'explode'
  store.setViewMode(next, null, { keepSelectionUntouched: true })
  emit('viewModeChange', store.viewMode)
}

function onToggleTour(): void {
  store.toggleTour()
  emit('toggleTour')
}

function onToggleLeft(): void {
  if (props.showLeft === undefined) {
    store.toggleLeftPanel()
  }
  emit('toggleLeft')
}

function onToggleRight(): void {
  if (props.showRight === undefined) {
    store.toggleRightPanel()
  }
  emit('toggleRight')
}

function toggleSource(): void {
  store.switchDataSource(store.dataSourceMode === 'simulator' ? 'websocket' : 'simulator')
}

function onSaveCustomSnapshot(): void {
  const name = customSnapName.value.trim() || `工况快照 ${new Date().toLocaleTimeString()}`
  store.saveCurrentAsSnapshot(name)
  customSnapName.value = ''
}

function onExportSnapshot(): void {
  const json = store.exportCurrentSnapshotJson()
  if (!json) return
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `reactor-snapshot-${Date.now()}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function onSnapshotFileChange(event: Event): void {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    store.importSnapshotJsonText(String(reader.result ?? ''))
  }
  reader.readAsText(file, 'utf-8')
}
</script>

<template>
  <header class="topbar hud-pill">
    <!-- 左段：精简品牌与状态微标 -->
    <div class="brand">
      <button
        class="brand-title-btn"
        title="回到纯净大片展厅态"
        @click="store.enterShowcaseClean()"
      >
        <span class="brand-dot" :class="{ alarm: store.criticalAlarmCount > 0 }" />
        <h1>100 L 脱酸孪生</h1>
      </button>

      <span v-if="store.isPlaybackActive" class="status-pill warn" title="当前正在回放历史帧，控制写入已锁定">
        <History :size="12" />
        <span>历史回放中（只读）</span>
      </span>

      <span
        v-else
        class="status-pill"
        :class="{
          danger: store.criticalAlarmCount > 0,
          warn: store.connectionStatus === 'error' || store.simPaused,
        }"
        :title="store.connectionDetail"
      >
        <ShieldAlert v-if="store.criticalAlarmCount > 0" :size="12" />
        <Pause v-else-if="store.simPaused" :size="12" />
        <Activity v-else :size="12" />
        <span>
          {{
            store.criticalAlarmCount > 0
              ? `${store.criticalAlarmCount} 项联锁`
              : store.simPaused
                ? '已暂停'
                : store.dataSourceMode === 'websocket'
                  ? 'PLC 实时'
                  : `${store.simSpeed}x`
          }}
        </span>
      </span>

      <span
        v-if="showFallbackBadge"
        class="status-pill warn"
        :title="store.modelLoadState.error || 'GLB 模型加载回退'"
      >
        <AlertTriangle :size="12" />
        <span>回退几何</span>
      </span>
    </div>

    <!-- 中段：精简机位 + 电影运镜 + 半剖/爆炸 + 界面三模式 -->
    <div class="center-stage">
      <nav class="presets" aria-label="视角预设">
        <button
          v-for="p in presets"
          :key="p.key"
          class="pill-btn"
          :class="{ active: store.activePreset === p.key && !store.tourActive }"
          @click="onSelectPreset(p.key)"
        >
          {{ p.label }}
        </button>
      </nav>

      <div class="preset-select-wrap" aria-label="窄屏视角选择">
        <Camera :size="13" class="preset-icon" />
        <select
          class="preset-select"
          :value="store.activePreset"
          aria-label="切换相机机位"
          @change="onSelectPresetChange"
        >
          <option v-for="p in presets" :key="p.key" :value="p.key">
            {{ p.label }}
          </option>
        </select>
      </div>

      <span class="bar-sep" />

      <button
        class="pill-btn tour-btn"
        :class="{ running: store.tourActive }"
        :title="store.tourActive ? '停止 24 秒电影自动巡检运镜（拖拽画面亦可随时停止）' : '启动 24 秒电影级全厂自动巡检运镜'"
        @click="onToggleTour"
      >
        <span v-if="store.tourActive" class="pulse-dot" />
        <Film v-else :size="13" />
        <span>{{ store.tourActive ? '运镜中' : '电影运镜' }}</span>
      </button>

      <button
        class="pill-btn"
        :class="{ active: store.viewMode === 'cutaway120' }"
        title="切换前向 120° 工程半剖（自动切换液相半透、不遮挡视野）"
        @click="onToggleCutaway"
      >
        <Scissors :size="13" />
        <span class="hide-lg">120° 半剖</span>
      </button>

      <button
        class="pill-btn"
        :class="{ active: store.viewMode === 'explode' }"
        title="R-201 三电机顶盖与前壳错峰爆炸拆解"
        @click="onToggleExplode"
      >
        <Maximize2 :size="13" />
        <span class="hide-lg">爆炸拆解</span>
      </button>

      <span class="bar-sep hide-xl" />

      <!-- 三界面模式无损切换（展示 / 运行 / 调试） -->
      <div class="mode-seg hide-xl" role="group" aria-label="界面模式切换">
        <button
          v-for="m in uiModes"
          :key="m.key"
          class="mode-btn"
          :class="{ active: store.uiMode === m.key }"
          title="切换界面呈现模式（严禁重置仿真状态）"
          @click="store.setUiMode(m.key)"
        >
          {{ m.label }}
        </button>
      </div>
    </div>

    <!-- 右段：时钟控制 + 命名快照 + 抽屉与环境开关 -->
    <div class="actions">
      <!-- 时钟控制（仿真态支持 1x/5x/20x + 单步；PLC 网关态标注实时同步不可变速） -->
      <div class="clock-group">
        <button
          class="icon-pill icon-only"
          :class="{ active: store.simPaused }"
          :title="store.simPaused ? '恢复仿真时钟' : '暂停仿真时钟（3D 自由巡检）'"
          aria-label="暂停或继续仿真"
          @click="store.toggleSimPaused()"
        >
          <Play v-if="store.simPaused" :size="14" />
          <Pause v-else :size="14" />
        </button>

        <button
          v-if="store.dataSourceMode === 'simulator'"
          class="icon-pill icon-only hide-lg"
          title="单步推进固定子步 (dt = 0.25s)"
          aria-label="单步推进"
          @click="store.stepSimOnce()"
        >
          <StepForward :size="14" />
        </button>

        <div
          v-if="store.dataSourceMode === 'simulator'"
          class="speed-seg hide-xl"
          role="group"
          aria-label="仿真倍速"
        >
          <button
            v-for="sp in speeds"
            :key="sp"
            class="speed-btn mono"
            :class="{ active: store.simSpeed === sp }"
            @click="store.setSimSpeed(sp)"
          >
            {{ sp }}x
          </button>
        </div>

        <span
          v-else
          class="plc-lock-pill hide-lg"
          title="外部 PLC 实时网关模式下不可变速"
        >
          实时同步不可变速
        </span>
      </div>

      <span class="bar-sep" />

      <!-- 命名工况与快照菜单 -->
      <div class="snap-anchor">
        <button
          class="icon-pill icon-only"
          :class="{ active: snapshotMenuOpen }"
          title="预置命名工况与断点续算快照"
          aria-label="工况快照"
          @click="snapshotMenuOpen = !snapshotMenuOpen"
        >
          <Bookmark :size="14" />
        </button>

        <Transition name="pfd-fold">
          <div v-if="snapshotMenuOpen" class="snap-popover panel-card">
            <div class="pop-head">
              <span>命名工况与快照 (v1)</span>
              <button class="pop-close" @click="snapshotMenuOpen = false">
                <X :size="13" />
              </button>
            </div>

            <div class="pop-section-lbl">预置标准工况</div>
            <div class="preset-snap-list">
              <button
                v-for="p in store.presetSnapshots"
                :key="p.id"
                class="snap-item"
                @click="store.loadPresetCondition(p.id); snapshotMenuOpen = false"
              >
                <strong>{{ p.name }}</strong>
                <small>{{ p.description }}</small>
              </button>
            </div>

            <div class="pop-divider" />

            <div class="pop-section-lbl">保存当前工况</div>
            <div class="save-row">
              <input
                v-model="customSnapName"
                type="text"
                class="snap-input"
                placeholder="输入快照名称"
              />
              <button class="btn btn-primary mini-snap-btn" @click="onSaveCustomSnapshot">
                <Save :size="12" />
              </button>
            </div>

            <div v-if="store.customSnapshots.length > 0" class="custom-snap-list">
              <div v-for="cs in store.customSnapshots" :key="cs.id" class="custom-snap-row">
                <button
                  class="custom-snap-load"
                  @click="store.loadSavedSnapshot(cs); snapshotMenuOpen = false"
                >
                  <span>{{ cs.name }}</span>
                  <small class="mono">t={{ cs.simulatorState.simTimeSec.toFixed(0) }}s</small>
                </button>
                <button
                  class="del-btn"
                  title="删除自定义快照"
                  @click="store.removeCustomSnapshot(cs.id)"
                >
                  <Trash2 :size="12" />
                </button>
              </div>
            </div>

            <div class="pop-foot">
              <button class="btn mini-snap-btn flex-1" @click="onExportSnapshot">
                <Download :size="12" />
                <span>导出 JSON</span>
              </button>
              <button class="btn mini-snap-btn flex-1" @click="snapFileInputRef?.click()">
                <Upload :size="12" />
                <span>导入 JSON</span>
              </button>
              <input
                ref="snapFileInputRef"
                type="file"
                accept=".json,application/json"
                class="hidden-file"
                @change="onSnapshotFileChange"
              />
            </div>
          </div>
        </Transition>
      </div>

      <button
        class="icon-pill icon-only"
        :class="{ active: store.playbackOpen || store.isPlaybackActive }"
        title="1800 点只读历史回放时间轴"
        aria-label="历史回放"
        @click="store.togglePlaybackBar()"
      >
        <History :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        :class="{ active: isLeftOpen }"
        title="安全工艺中控与故障注入"
        aria-label="工艺控制"
        @click="onToggleLeft"
      >
        <SlidersHorizontal :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        :class="{ active: isRightOpen }"
        title="实时曲线、结构化报警、审计与台账"
        aria-label="实时曲线"
        @click="onToggleRight"
      >
        <LineChart :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        :class="{ active: store.pfdExpanded }"
        title="展开或收起顶部工艺流程图（PFD）"
        aria-label="流程图"
        @click="store.togglePfd()"
      >
        <GitBranch :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        :class="{ active: store.themeMode === 'light' }"
        :title="store.themeMode === 'dark' ? '切换至洁净浅棚模式（不重置仿真）' : '切换至暗夜科技展台（不重置仿真）'"
        aria-label="切换暗夜与浅棚主题"
        @click="store.toggleThemeMode()"
      >
        <Sun v-if="store.themeMode === 'dark'" :size="14" />
        <Moon v-else :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        :class="{ active: store.dataSourceMode === 'websocket' }"
        :title="store.dataSourceMode === 'simulator' ? '当前本地仿真，点击切换外部 PLC 网关' : '当前 PLC 网关，点击切回本地仿真'"
        aria-label="切换数据源"
        @click="toggleSource"
      >
        <Plug :size="14" />
      </button>

      <button
        class="icon-pill icon-only"
        title="恢复初始工艺工况"
        aria-label="复位工况"
        @click="store.resetPlant()"
      >
        <RotateCcw :size="14" />
      </button>
    </div>
  </header>

  <!-- 自动续算/版本不兼容/跨标签写锁轻提示条 -->
  <Transition name="pfd-fold">
    <div v-if="store.storageNotice" class="storage-toast hud-pill" role="status">
      <span>{{ store.storageNotice }}</span>
      <button class="toast-close" @click="store.dismissStorageNotice()">
        <X :size="12" />
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.topbar {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: min(1380px, calc(100vw - 24px));
  z-index: 24;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 9px 5px 13px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-shrink: 0;
}

.brand-title-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  padding: 2px 3px 2px 0;
}

.brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--accent-cyan);
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.75);
  flex-shrink: 0;
}

.brand-dot.alarm {
  background: var(--accent-red);
  box-shadow: 0 0 10px rgba(239, 68, 68, 0.85);
}

h1 {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--accent-blue-soft);
  border: 1px solid var(--accent-blue-border);
  color: var(--accent-cyan);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.status-pill.danger {
  background: var(--accent-red-soft);
  border-color: var(--accent-red-border);
  color: var(--accent-red);
}

.status-pill.warn {
  background: var(--accent-amber-soft);
  border-color: var(--accent-amber-border);
  color: var(--accent-amber);
}

.center-stage {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.presets,
.mode-seg,
.speed-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
}

.pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 27px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 140ms ease, background-color 150ms ease, color 150ms ease;
}

.pill-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.pill-btn:active {
  transform: scale(0.96);
}

.pill-btn.active {
  background: var(--accent-blue);
  border-color: var(--accent-blue);
  color: #ffffff;
}

.mode-btn,
.speed-btn {
  min-height: 24px;
  padding: 0 7px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.mode-btn.active,
.speed-btn.active {
  background: var(--accent-blue);
  color: #ffffff;
}

.tour-btn {
  background: var(--accent-blue-soft);
  border-color: var(--accent-blue-border);
  color: var(--accent-cyan);
  font-weight: 600;
}

.tour-btn.running {
  background: var(--accent-blue);
  border-color: var(--accent-cyan);
  color: #ffffff;
}

.bar-sep {
  width: 1px;
  height: 15px;
  background: var(--border-subtle);
  margin: 0 2px;
  flex-shrink: 0;
}

.preset-select-wrap {
  display: none;
  align-items: center;
  gap: 4px;
}

.preset-icon {
  color: var(--text-muted);
}

.preset-select {
  min-height: 28px;
  padding: 0 7px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-surface-solid);
  color: var(--text-primary);
  font-size: 11.5px;
}

.actions,
.clock-group {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.plc-lock-pill {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
  font-size: 10.5px;
  white-space: nowrap;
}

.icon-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 29px;
  padding: 0 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
  transition: transform 140ms ease, background-color 150ms ease, color 150ms ease;
}

.icon-pill:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.icon-pill:active {
  transform: scale(0.96);
}

.icon-pill.active {
  background: var(--accent-blue-soft);
  border-color: var(--accent-blue-border);
  color: var(--accent-cyan);
}

.icon-pill.icon-only {
  width: 30px;
  padding: 0;
}

.snap-anchor {
  position: relative;
}

.snap-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: 300px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  z-index: 30;
}

.pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  font-weight: 600;
}

.pop-close {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.pop-section-lbl {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
}

.preset-snap-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.snap-item {
  text-align: left;
  padding: 7px 9px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  color: var(--text-primary);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.snap-item:hover {
  border-color: var(--accent-blue-border);
  background: var(--accent-blue-soft);
}

.snap-item strong {
  font-size: 12px;
}

.snap-item small {
  font-size: 10.5px;
  color: var(--text-secondary);
  line-height: 1.35;
}

.pop-divider {
  height: 1px;
  background: var(--border-subtle);
}

.save-row {
  display: flex;
  gap: 5px;
}

.snap-input {
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface-solid);
  color: var(--text-primary);
  font-size: 12px !important;
}

.mini-snap-btn {
  min-height: 28px;
  padding: 0 8px;
  font-size: 11px;
}

.custom-snap-list {
  max-height: 110px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.custom-snap-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.custom-snap-load {
  flex: 1;
  display: flex;
  justify-content: space-between;
  padding: 4px 7px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-muted);
  color: var(--text-primary);
  font-size: 11.5px;
  cursor: pointer;
}

.del-btn {
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.del-btn:hover {
  color: var(--accent-red);
}

.pop-foot {
  display: flex;
  gap: 6px;
}

.flex-1 {
  flex: 1;
}

.hidden-file {
  display: none;
}

.storage-toast {
  position: fixed;
  top: 62px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 23;
  padding: 5px 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--accent-cyan);
  border-color: var(--accent-blue-border);
}

.toast-close {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

@media (max-width: 1360px) {
  .hide-xl {
    display: none;
  }
}

@media (max-width: 1180px) {
  .presets {
    display: none;
  }
  .preset-select-wrap {
    display: inline-flex;
  }
  .hide-lg {
    display: none;
  }
}

@media (max-width: 900px) {
  .topbar {
    top: 8px;
    border-radius: 14px;
    padding: 5px 7px;
  }
  .status-pill {
    display: none;
  }
  .pill-btn,
  .icon-pill,
  .preset-select {
    min-height: 44px;
  }
  .icon-pill.icon-only {
    width: 44px;
  }
}
</style>
