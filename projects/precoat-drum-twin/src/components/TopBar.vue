<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Cpu,
  Disc3,
  FileCheck2,
  Maximize,
  Minimize,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Radio,
  Sun,
} from 'lucide-vue-next'
import type { ProcessStageId, SimSpeed } from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()
const isFullscreen = ref(false)

const SPEED_CYCLE: readonly SimSpeed[] = [1, 2, 5]

const stageGroup = computed(() => store.currentStageSpec.groupId)

const anyPanelOpen = computed(() => store.leftPanelOpen || store.rightPanelOpen)

const statusTone = computed<'danger' | 'warn' | 'ok'>(() => {
  if (store.vacuumDropFault || store.criticalAlarmCount > 0) return 'danger'
  if (store.activeAlarms.length > 0) return 'warn'
  return 'ok'
})

const sourceTitle = computed(() => {
  if (store.sourceMode === 'local') {
    return '当前：本地物理仿真内核（点击切换至 PLC WebSocket 网关）'
  }
  return `PLC 网关 (${store.wsStatus})：${store.wsStatusDetail}（点击切回本地仿真）`
})

function selectStage(id: ProcessStageId): void {
  store.setStage(id)
}

function cycleSpeed(): void {
  const idx = SPEED_CYCLE.indexOf(store.simSpeed)
  const next = SPEED_CYCLE[(idx + 1) % SPEED_CYCLE.length] ?? 1
  store.setSimSpeed(next)
}

function toggleSource(): void {
  store.setSourceMode(store.sourceMode === 'local' ? 'ws' : 'local')
}

function onFullscreenChange(): void {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen()
    } else {
      await document.exitFullscreen()
    }
  } catch {
    // Fullscreen API may be restricted in headless or embedded contexts
  }
}

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})
</script>

<template>
  <header class="topbar studio-surface" role="banner">
    <!-- Left: Brand + Core Stage Badge -->
    <div class="topbar__left">
      <div class="brand-mark" aria-hidden="true">
        <Disc3 :size="16" :stroke-width="2.1" />
      </div>
      <div class="brand-meta">
        <h1 class="brand-title">转鼓真空过滤机 3D 结构数字孪生</h1>
      </div>
      <span class="stage-badge" :class="`stage-badge--${statusTone}`">
        <span class="stage-badge__dot" />
        <span class="stage-badge__text">{{ store.currentStageSpec.shortTitle }}</span>
      </span>
    </div>

    <!-- Center: 4-Stage Process Capsule Switcher (with 2A/2B & 4A/4B sub-pills) -->
    <nav class="stage-bar" aria-label="工艺四阶段切换">
      <button
        type="button"
        class="stage-pill touch-target"
        :class="{ 'is-active': stageGroup === 'stage-1' }"
        @click="selectStage('stage-1')"
      >
        <span class="stage-pill__num">01</span>
        <span>配料</span>
      </button>

      <div class="stage-group" :class="{ 'is-active': stageGroup === 'stage-2' }">
        <button
          type="button"
          class="stage-pill stage-pill--head touch-target"
          :class="{ 'is-active': stageGroup === 'stage-2' }"
          @click="selectStage(stageGroup === 'stage-2' ? store.stageId : 'stage-2a')"
        >
          <span class="stage-pill__num">02</span>
          <span>预涂挂层</span>
        </button>
        <div class="sub-pills">
          <button
            type="button"
            class="sub-pill touch-target"
            :class="{ 'is-active': store.stageId === 'stage-2a' }"
            title="2A：闭路循环铺设 50mm 预涂层"
            @click="selectStage('stage-2a')"
          >
            2A
          </button>
          <button
            type="button"
            class="sub-pill touch-target"
            :class="{ 'is-active': store.stageId === 'stage-2b' }"
            title="2B：余液回罐与保压换向（严关 d-3）"
            @click="selectStage('stage-2b')"
          >
            2B
          </button>
        </div>
      </div>

      <button
        type="button"
        class="stage-pill touch-target"
        :class="{ 'is-active': stageGroup === 'stage-3' }"
        @click="selectStage('stage-3')"
      >
        <span class="stage-pill__num">03</span>
        <span>正常过滤刮料</span>
      </button>

      <div class="stage-group" :class="{ 'is-active': stageGroup === 'stage-4' }">
        <button
          type="button"
          class="stage-pill stage-pill--head touch-target"
          :class="{ 'is-active': stageGroup === 'stage-4' }"
          @click="selectStage(stageGroup === 'stage-4' ? store.stageId : 'stage-4a')"
        >
          <span class="stage-pill__num">04</span>
          <span>残液排污</span>
        </button>
        <div class="sub-pills">
          <button
            type="button"
            class="sub-pill touch-target"
            :class="{ 'is-active': store.stageId === 'stage-4a' }"
            title="4A：剩余原浆回收至 2-A（开 a-3 关 a-2）"
            @click="selectStage('stage-4a')"
          >
            4A
          </button>
          <button
            type="button"
            class="sub-pill touch-target"
            :class="{ 'is-active': store.stageId === 'stage-4b' }"
            title="4B：停机联锁关 6-1 与 5-2 槽底排污"
            @click="selectStage('stage-4b')"
          >
            4B
          </button>
        </div>
      </div>
    </nav>

    <!-- Right: Sim Controls, Source Toggle, Theme, 5 Corrections, Panel & Fullscreen -->
    <div class="topbar__right">
      <div class="control-cluster">
        <button
          type="button"
          class="studio-btn studio-btn--icon"
          :title="store.simRunning ? '暂停仿真' : '继续仿真'"
          :aria-label="store.simRunning ? '暂停仿真' : '继续仿真'"
          @click="store.toggleSimRunning()"
        >
          <Pause v-if="store.simRunning" :size="14" />
          <Play v-else :size="14" />
        </button>
        <button
          type="button"
          class="studio-btn speed-btn tabular-nums"
          title="切换仿真倍速（1x / 2x / 5x）"
          @click="cycleSpeed"
        >
          {{ store.simSpeed }}x
        </button>
      </div>

      <button
        type="button"
        class="studio-btn source-btn"
        :class="{
          'studio-btn--soft': store.sourceMode === 'ws' && store.wsStatus === 'connected',
          'studio-btn--danger': store.sourceMode === 'ws' && store.wsStatus === 'fallback',
        }"
        :title="sourceTitle"
        @click="toggleSource"
      >
        <Cpu v-if="store.sourceMode === 'local'" :size="14" />
        <Radio v-else :size="14" />
        <span class="hide-narrow">
          {{ store.sourceMode === 'local' ? '本地仿真' : store.wsStatus === 'connected' ? 'PLC 在线' : 'PLC 回退' }}
        </span>
      </button>

      <button
        type="button"
        class="studio-btn corrections-btn"
        title="查看原纸质图纸 5 处工程纠错说明"
        @click="store.setCorrectionsModalOpen(true)"
      >
        <FileCheck2 :size="14" />
        <span class="hide-narrow">图纸纠错</span>
        <span class="count-chip tabular-nums">5</span>
      </button>

      <button
        type="button"
        class="studio-btn studio-btn--icon"
        :title="store.themeMode === 'light' ? '切换至暗色巡检模式' : '切换至明亮摄影棚模式'"
        :aria-label="store.themeMode === 'light' ? '切换至暗色巡检模式' : '切换至明亮摄影棚模式'"
        @click="store.toggleThemeMode()"
      >
        <Moon v-if="store.themeMode === 'light'" :size="14" />
        <Sun v-else :size="14" />
      </button>

      <button
        type="button"
        class="studio-btn studio-btn--icon"
        :class="{ 'studio-btn--soft': !anyPanelOpen }"
        :title="anyPanelOpen ? '收起左右面板（纯净 3D 展示）' : '展开左右结构与监测面板'"
        :aria-label="anyPanelOpen ? '收起左右面板' : '展开左右面板'"
        @click="store.togglePanels()"
      >
        <PanelLeftClose v-if="anyPanelOpen" :size="14" />
        <PanelLeftOpen v-else :size="14" />
      </button>

      <button
        type="button"
        class="studio-btn studio-btn--icon hide-mobile"
        :title="isFullscreen ? '退出全屏' : '进入全屏'"
        :aria-label="isFullscreen ? '退出全屏' : '进入全屏'"
        @click="toggleFullscreen"
      >
        <Minimize v-if="isFullscreen" :size="14" />
        <Maximize v-else :size="14" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 30;
  height: var(--topbar-height);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 14px;
  border-top: none;
  border-left: none;
  border-right: none;
  border-radius: 0;
}

.topbar__left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-shrink: 0;
}

.brand-mark {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  background-color: var(--accent-primary);
  color: var(--text-inverse);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-title {
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: var(--text-primary);
  white-space: nowrap;
}

.stage-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  font-weight: 600;
  border: 1px solid transparent;
  white-space: nowrap;
}

.stage-badge--ok {
  background-color: var(--accent-ok-soft);
  border-color: var(--accent-ok-border);
  color: var(--accent-ok);
}

.stage-badge--warn {
  background-color: var(--accent-warn-soft);
  border-color: var(--accent-warn-border);
  color: var(--accent-warn);
}

.stage-badge--danger {
  background-color: var(--accent-danger-soft);
  border-color: var(--accent-danger-border);
  color: var(--accent-danger);
}

.stage-badge__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: currentColor;
}

/* Center Stage Bar */
.stage-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background-color: var(--bg-panel-muted);
  border: 1px solid var(--border-hairline);
  overflow-x: auto;
  scrollbar-width: none;
}

.stage-bar::-webkit-scrollbar {
  display: none;
}

.stage-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border-radius: var(--radius-pill);
  padding-right: 3px;
  transition: background-color 160ms ease;
}

.stage-group.is-active {
  background-color: var(--bg-panel);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}

.stage-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius-pill);
  background-color: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition:
    transform 140ms var(--ease-studio),
    background-color 160ms ease,
    color 160ms ease;
}

.stage-pill:hover {
  color: var(--text-primary);
  background-color: var(--bg-hover);
}

.stage-pill:active {
  transform: scale(0.97);
}

.stage-pill.is-active {
  background-color: var(--accent-primary);
  color: var(--text-inverse);
}

.stage-pill--head.is-active {
  background-color: transparent;
  color: var(--accent-primary);
  font-weight: 600;
}

.stage-pill__num {
  font-family: var(--font-mono);
  font-size: 10.5px;
  opacity: 0.78;
}

.sub-pills {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.sub-pill {
  height: 22px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background-color: transparent;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 140ms var(--ease-studio),
    background-color 150ms ease,
    color 150ms ease;
}

.sub-pill:hover {
  color: var(--text-primary);
  background-color: var(--bg-hover);
}

.sub-pill.is-active {
  background-color: var(--accent-primary);
  color: var(--text-inverse);
}

/* Right Controls */
.topbar__right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.control-cluster {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.speed-btn {
  min-width: 38px;
  padding: 0 7px;
  font-size: 11.5px;
  font-weight: 600;
}

.count-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
  font-size: 10.5px;
  font-weight: 700;
}

@media (max-width: 1320px) {
  .stage-badge {
    display: none;
  }
}

@media (max-width: 1180px) {
  .hide-narrow {
    display: none;
  }
  .brand-title {
    font-size: 12.5px;
  }
}

@media (max-width: 900px) {
  .topbar {
    height: auto;
    min-height: 52px;
    flex-wrap: wrap;
    padding: 6px 10px;
    gap: 6px;
  }

  .brand-title {
    font-size: 12.5px;
  }

  .stage-bar {
    order: 3;
    width: 100%;
    justify-content: flex-start;
  }

  .stage-pill {
    min-height: 44px;
  }

  .sub-pill {
    min-height: 36px;
    min-width: 36px;
  }

  .hide-mobile {
    display: none;
  }
}
</style>
