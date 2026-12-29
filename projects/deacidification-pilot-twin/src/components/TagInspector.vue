<script setup lang="ts">
import {
  ArrowLeft,
  ArrowRight,
  Cpu,
  Focus,
  Layers,
  Maximize2,
  Scissors,
  X,
} from 'lucide-vue-next'
import { computed } from 'vue'
import type { EquipmentId } from '@/core/tags'
import type { CameraPresetKey, SemanticLayerKey } from '@/scene/types'
import { usePlantStore } from '@/stores/plantStore'

const emit = defineEmits<{
  (e: 'focus', preset: CameraPresetKey): void
  (e: 'focusEquipment', equipmentId: EquipmentId, preset: CameraPresetKey): void
}>()

const store = usePlantStore()

const layerLabelMap: Record<SemanticLayerKey, string> = {
  shell: '设备外壳',
  jacket: '加热夹套',
  liquid: '液相与分层',
  internals: '轴系与内件',
  instruments: '探头与现场表',
  pipes: '管网与流向',
}

const highlightedTagId = computed(() => store.selectedPart?.tagId ?? null)

function formatValue(tagId: string, precision: number): string {
  const val = store.snapshot?.tags[tagId]
  if (val === undefined) return '--'
  if (tagId === 'PSV-01') return val >= 0.5 ? '泄压开启' : '闭合'
  return val.toFixed(precision)
}

function isAlarm(tagId: string, low?: number, high?: number): boolean {
  const val = store.snapshot?.tags[tagId]
  if (val === undefined) return false
  if (low !== undefined && val < low) return true
  if (high !== undefined && val >= high) return true
  return false
}

function onJumpEquipment(id: EquipmentId, preset: CameraPresetKey): void {
  if (store.tourActive) store.setTourActive(false)
  store.selectEquipment(id)
  store.setActivePreset(preset)
  emit('focus', preset)
  emit('focusEquipment', id, preset)
}

function onCloseInspector(): void {
  store.selectPart(null)
  store.selectEquipment(null)
}
</script>

<template>
  <Transition name="pop-up">
    <section
      v-if="store.selectedEquipment || store.selectedPart"
      class="inspector panel-card"
      aria-label="设备与子部件点位检视卡"
    >
      <!-- 穿透点选子部件/管段高亮卡片 -->
      <div v-if="store.selectedPart" class="subpart-banner">
        <div class="subpart-main">
          <span class="subpart-pill">
            <Layers :size="12" />
            {{ layerLabelMap[store.selectedPart.layer] }}
          </span>
          <strong class="subpart-name">{{ store.selectedPart.label }}</strong>
          <span class="mono muted subpart-node">{{ store.selectedPart.nodeName }}</span>
          <span v-if="store.selectedPart.tagId" class="tag-pill">
            关联位号 {{ store.selectedPart.tagId }}
          </span>
          <span v-if="store.selectedPart.pipeId" class="tag-pill">
            管段 {{ store.selectedPart.pipeId }}
          </span>
        </div>
        <button
          class="subpart-clear"
          title="清除子部件高亮"
          @click="store.selectPart(null)"
        >
          <X :size="13" />
        </button>
      </div>
      <p v-if="store.selectedPart?.description" class="subpart-desc">
        {{ store.selectedPart.description }}
      </p>

      <!-- 设备主头 -->
      <div v-if="store.selectedEquipment" class="inspector-head">
        <div class="head-info">
          <div class="eq-title-row">
            <span class="eq-code">{{ store.selectedEquipment.code }}</span>
            <h2>{{ store.selectedEquipment.name }}</h2>
            <span class="eq-sub">{{ store.selectedEquipment.subtitle }}</span>
          </div>
          <p class="eq-role">{{ store.selectedEquipment.role }}</p>
        </div>

        <div class="head-btns">
          <button
            class="btn small-btn"
            :class="{ 'btn-primary': store.viewMode === 'cutaway120' }"
            title="开启前向 120° 工程半剖查看内部"
            @click="store.toggleCutaway()"
          >
            <Scissors :size="13" />
            <span>半剖</span>
          </button>
          <button
            v-if="store.selectedEquipment.id === 'REACTOR_100L'"
            class="btn small-btn"
            :class="{ 'btn-primary': store.viewMode === 'explode' }"
            title="上提顶盖与三电机爆炸拆解"
            @click="store.setViewMode(store.viewMode === 'explode' ? 'overview' : 'explode')"
          >
            <Maximize2 :size="13" />
            <span>爆炸</span>
          </button>
          <button
            class="btn small-btn"
            @click="emit('focus', store.selectedEquipment.cameraPreset)"
          >
            <Focus :size="14" />
            <span>聚焦</span>
          </button>
          <button
            class="btn small-btn icon-only"
            title="关闭点位卡"
            @click="onCloseInspector"
          >
            <X :size="14" />
          </button>
        </div>
      </div>

      <!-- 上下游工艺设备快捷跳转 -->
      <div
        v-if="
          store.selectedEquipmentTopology &&
          (store.selectedEquipmentTopology.upstream.length > 0 ||
            store.selectedEquipmentTopology.downstream.length > 0)
        "
        class="topo-row"
      >
        <div v-if="store.selectedEquipmentTopology.upstream.length > 0" class="topo-group">
          <span class="topo-lbl">
            <ArrowLeft :size="11" />
            上游
          </span>
          <button
            v-for="eq in store.selectedEquipmentTopology.upstream"
            :key="eq.id"
            class="topo-chip"
            @click="onJumpEquipment(eq.id, eq.cameraPreset)"
          >
            <span class="mono">{{ eq.code }}</span>
            <span>{{ eq.name }}</span>
          </button>
        </div>

        <div v-if="store.selectedEquipmentTopology.downstream.length > 0" class="topo-group">
          <span class="topo-lbl">
            下游
            <ArrowRight :size="11" />
          </span>
          <button
            v-for="eq in store.selectedEquipmentTopology.downstream"
            :key="eq.id"
            class="topo-chip"
            @click="onJumpEquipment(eq.id, eq.cameraPreset)"
          >
            <span class="mono">{{ eq.code }}</span>
            <span>{{ eq.name }}</span>
          </button>
        </div>
      </div>

      <!-- 测点与 PLC 映射表 -->
      <div v-if="store.selectedEquipmentTags.length > 0" class="tag-table-wrap">
        <table class="tag-table">
          <thead>
            <tr>
              <th>位号</th>
              <th>测点</th>
              <th>实时值</th>
              <th>
                <span class="plc-col"><Cpu :size="12" /> PLC 地址</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="tag in store.selectedEquipmentTags"
              :key="tag.id"
              :class="{
                alarm: isAlarm(tag.id, tag.lowAlarm, tag.highAlarm),
                highlighted: highlightedTagId === tag.id,
              }"
            >
              <td class="mono bold">{{ tag.id }}</td>
              <td>{{ tag.label }}</td>
              <td class="mono val">
                {{ formatValue(tag.id, tag.precision) }}
                <span class="unit">{{ tag.unit }}</span>
              </td>
              <td class="mono muted">{{ tag.plcAddress }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.inspector {
  position: fixed;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 380px));
  min-width: 340px;
  max-height: 295px;
  z-index: 20;
  padding: 11px 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.subpart-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--accent-blue-soft);
  border: 1px solid var(--accent-blue-border);
}

.subpart-main {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
}

.subpart-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--accent-blue);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
}

.subpart-name {
  color: var(--text-primary);
}

.subpart-node {
  font-size: 10.5px;
}

.tag-pill {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--bg-surface-solid);
  border: 1px solid var(--accent-blue-border);
  color: var(--accent-cyan);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

.subpart-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.subpart-clear:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.subpart-desc {
  font-size: 11.5px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.inspector-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.head-info {
  min-width: 0;
}

.eq-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.eq-code {
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--accent-blue);
  color: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
}

h2 {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.eq-sub {
  font-size: 12px;
  color: var(--accent-cyan);
  font-weight: 500;
}

.eq-role {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.head-btns {
  display: flex;
  gap: 5px;
  flex-shrink: 0;
}

.small-btn {
  min-height: 28px;
  padding: 0 8px;
  font-size: 11.5px;
}

.icon-only {
  width: 28px;
  padding: 0;
}

.topo-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 4px 0 2px;
  border-top: 1px solid var(--border-subtle);
}

.topo-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.topo-lbl {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  color: var(--text-muted);
  font-weight: 600;
}

.topo-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--bg-muted);
  color: var(--text-primary);
  font-size: 11px;
  cursor: pointer;
  transition: transform 140ms ease, background-color 140ms ease, border-color 140ms ease;
}

.topo-chip:hover {
  background: var(--accent-blue-soft);
  border-color: var(--accent-blue-border);
  color: var(--accent-cyan);
}

.topo-chip:active {
  transform: scale(0.96);
}

.tag-table-wrap {
  overflow-y: auto;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
}

.tag-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.tag-table th {
  position: sticky;
  top: 0;
  background: var(--bg-surface-elevated);
  color: var(--text-secondary);
  font-weight: 600;
  text-align: left;
  padding: 5px 10px;
  border-bottom: 1px solid var(--border-subtle);
}

.tag-table td {
  padding: 5px 10px;
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-primary);
}

.tag-table tr:last-child td {
  border-bottom: none;
}

.tag-table tr.highlighted {
  background: var(--accent-blue-soft);
  color: var(--accent-cyan);
}

.tag-table tr.highlighted td {
  color: var(--accent-cyan);
}

.tag-table tr.alarm {
  background: var(--accent-red-soft);
}

.tag-table tr.alarm td {
  color: var(--accent-red);
}

.plc-col {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}

.bold {
  font-weight: 600;
}

.val {
  font-weight: 600;
}

.unit {
  font-size: 11px;
  color: var(--text-muted);
  margin-left: 2px;
}

.muted {
  color: var(--text-muted);
}

@media (max-width: 1024px) {
  .inspector {
    width: calc(100vw - 24px);
    min-width: 0;
  }
}

@media (max-width: 900px) {
  .small-btn,
  .topo-chip {
    min-height: 36px;
  }
}
</style>
