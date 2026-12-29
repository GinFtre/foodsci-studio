<script setup lang="ts">
import { History, Radio, X } from 'lucide-vue-next'
import { computed } from 'vue'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()

const totalFrames = computed(() => store.playbackBuffer.length)
const maxIndex = computed(() => Math.max(0, totalFrames.value - 1))
const currentIndex = computed(() =>
  store.playbackIndex !== null ? store.playbackIndex : maxIndex.value,
)

function formatSec(secRaw: number): string {
  const sec = Math.max(0, Math.floor(secRaw))
  const mm = String(Math.floor(sec / 60)).padStart(2, '0')
  const ss = String(sec % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

const currentTimeLabel = computed(() => {
  const frame = store.playbackBuffer[currentIndex.value]
  return frame ? formatSec(frame.simTimeSec) : '00:00'
})

const latestTimeLabel = computed(() => {
  const last = store.playbackBuffer[maxIndex.value]
  return last ? formatSec(last.simTimeSec) : '00:00'
})

function onScrub(event: Event): void {
  const idx = Number((event.target as HTMLInputElement).value)
  if (idx >= maxIndex.value) {
    store.exitPlayback()
  } else {
    store.setPlaybackIndex(idx)
  }
}

function onReturnLive(): void {
  store.exitPlayback()
}
</script>

<template>
  <Transition name="toolbar-drop">
    <section
      v-if="store.playbackOpen || store.isPlaybackActive"
      class="playback-bar hud-pill"
      :class="{ 'is-shifted': Boolean(store.selectedEquipment || store.selectedPart) }"
      aria-label="1800 点只读历史回放时间轴"
    >
      <div class="pb-left">
        <History :size="14" class="pb-icon" />
        <span class="pb-badge" :class="{ active: store.isPlaybackActive }">
          {{ store.isPlaybackActive ? '历史回放中（只读）' : '实时跟踪' }}
        </span>
        <span class="mono pb-time">{{ currentTimeLabel }} / {{ latestTimeLabel }}</span>
      </div>

      <div class="pb-slider-wrap">
        <input
          type="range"
          min="0"
          :max="maxIndex"
          step="1"
          :value="currentIndex"
          :disabled="totalFrames <= 1"
          aria-label="拖动回放历史工艺时刻"
          @input="onScrub"
        />
      </div>

      <div class="pb-right">
        <span class="mono muted pb-count">{{ totalFrames }}/1800s</span>
        <button
          v-if="store.isPlaybackActive"
          class="btn btn-primary pb-btn"
          title="退出只读回放并返回最新实时画面"
          @click="onReturnLive"
        >
          <Radio :size="13" />
          <span>返回实时</span>
        </button>
        <button
          class="close-btn"
          title="关闭回放时间轴"
          @click="store.togglePlaybackBar()"
        >
          <X :size="13" />
        </button>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.playback-bar {
  position: fixed;
  left: 50%;
  bottom: 66px;
  transform: translateX(-50%);
  width: min(680px, calc(100vw - 40px));
  z-index: 21;
  padding: 6px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
}

.playback-bar.is-shifted {
  bottom: 320px;
}

.pb-left {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pb-icon {
  color: var(--accent-cyan);
}

.pb-badge {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.pb-badge.active {
  background: var(--accent-amber-soft);
  border-color: var(--accent-amber-border);
  color: var(--accent-amber);
}

.pb-time {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.pb-slider-wrap {
  flex: 1;
  min-width: 110px;
  display: flex;
  align-items: center;
}

.pb-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pb-count {
  font-size: 10.5px;
}

.pb-btn {
  min-height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
  border-radius: 999px;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.muted {
  color: var(--text-muted);
}
</style>
