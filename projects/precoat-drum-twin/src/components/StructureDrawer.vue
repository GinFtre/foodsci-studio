<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  ShieldAlert,
  X,
} from 'lucide-vue-next'
import {
  AUXILIARY_UNIT_PARTS,
  CORE_DRUM_PARTS,
  PROCESS_PUMP_PARTS,
  VACUUM_UNIT_PARTS,
  type EquipmentPartMeta,
} from '@/core/equipmentMeta'
import { TECH_BARRIERS } from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()

const activeTab = ref<'structure' | 'barriers'>('structure')
const pumpsExpanded = ref(false)
const auxExpanded = ref(false)

watch(
  () => store.activeBarrierId,
  (id) => {
    if (id) {
      activeTab.value = 'barriers'
    }
  },
)

function onPartClick(part: EquipmentPartMeta): void {
  if (store.selectedPartId === part.id && !store.activeBarrierId) {
    store.selectPart(null)
    return
  }
  store.selectPart(part.id, { focusCamera: true })
}

function jumpToBarrierByCode(code: string): void {
  const found = TECH_BARRIERS.find((b) => b.code === code)
  if (!found) return
  activeTab.value = 'barriers'
  store.activateBarrier(found.id)
}

function onBarrierClick(barrierId: string): void {
  if (store.activeBarrierId === barrierId) {
    store.activateBarrier(null)
    return
  }
  store.activateBarrier(barrierId)
}
</script>

<template>
  <Transition name="slide-left">
    <aside
      v-if="store.leftPanelOpen"
      class="drawer-left studio-surface"
      aria-label="核心结构拆解与技术壁垒面板"
    >
      <!-- Header: 2-Tab Switcher + Collapse -->
      <div class="drawer-head">
        <div class="tab-switch" role="tablist">
          <button
            type="button"
            role="tab"
            class="tab-btn touch-target"
            :aria-selected="activeTab === 'structure'"
            :class="{ 'is-active': activeTab === 'structure' }"
            @click="activeTab = 'structure'"
          >
            <Boxes :size="13" />
            <span>结构拆解</span>
          </button>
          <button
            type="button"
            role="tab"
            class="tab-btn touch-target"
            :aria-selected="activeTab === 'barriers'"
            :class="{ 'is-active': activeTab === 'barriers' }"
            @click="activeTab = 'barriers'"
          >
            <ShieldAlert :size="13" />
            <span>技术壁垒</span>
            <span class="tab-count tabular-nums">6</span>
          </button>
        </div>

        <button
          type="button"
          class="studio-btn studio-btn--icon collapse-btn"
          title="收起左侧面板"
          aria-label="收起左侧面板"
          @click="store.setLeftPanelOpen(false)"
        >
          <ChevronLeft :size="15" />
        </button>
      </div>

      <!-- Tab 1: Core Equipment Structure Tree -->
      <div v-if="activeTab === 'structure'" class="drawer-body studio-scroll">
        <!-- Group 1: Hero Core Drum Filter (12 Parts) -->
        <section class="tree-group">
          <div class="group-header group-header--hero">
            <span class="group-title">核心主机：转鼓真空过滤机</span>
            <span class="group-badge tabular-nums">{{ CORE_DRUM_PARTS.length }} 部件</span>
          </div>

          <div class="part-list">
            <div
              v-for="(part, idx) in CORE_DRUM_PARTS"
              :key="part.id"
              class="part-card"
              :class="{
                'is-selected': store.selectedPartId === part.id,
                'is-hovered': store.hoveredPartId === part.id && store.selectedPartId !== part.id,
              }"
            >
              <button
                type="button"
                class="part-row touch-target"
                @click="onPartClick(part)"
              >
                <span class="part-idx tabular-nums">{{ String(idx + 1).padStart(2, '0') }}</span>
                <span class="part-name">{{ part.name }}</span>
                <Crosshair :size="12" class="part-focus-icon" />
              </button>

              <div v-if="store.selectedPartId === part.id" class="part-detail">
                <div class="detail-block">
                  <span class="detail-label">结构原理</span>
                  <p class="detail-text">{{ part.summary }}</p>
                </div>
                <div class="detail-block">
                  <span class="detail-label">装配与加工精度</span>
                  <p class="detail-text">{{ part.engineeringDetail }}</p>
                </div>
                <div class="detail-block">
                  <span class="detail-label">剖面观察要点</span>
                  <p class="detail-text detail-text--tip">{{ part.cutawayTip }}</p>
                </div>
                <div v-if="part.barrierIds.length > 0" class="detail-barriers">
                  <button
                    v-for="code in part.barrierIds"
                    :key="code"
                    type="button"
                    class="barrier-link-chip"
                    @click.stop="jumpToBarrierByCode(code)"
                  >
                    <ShieldAlert :size="11" />
                    <span>壁垒 {{ code }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Group 2: Vacuum Separation Core (3 Parts) -->
        <section class="tree-group">
          <div class="group-header">
            <span class="group-title">真空分离核心</span>
            <span class="group-badge tabular-nums">{{ VACUUM_UNIT_PARTS.length }} 部件</span>
          </div>

          <div class="part-list">
            <div
              v-for="part in VACUUM_UNIT_PARTS"
              :key="part.id"
              class="part-card"
              :class="{ 'is-selected': store.selectedPartId === part.id }"
            >
              <button
                type="button"
                class="part-row touch-target"
                @click="onPartClick(part)"
              >
                <span class="part-dot" />
                <span class="part-name">{{ part.name }}</span>
                <Crosshair :size="12" class="part-focus-icon" />
              </button>

              <div v-if="store.selectedPartId === part.id" class="part-detail">
                <div class="detail-block">
                  <span class="detail-label">结构原理</span>
                  <p class="detail-text">{{ part.summary }}</p>
                </div>
                <div class="detail-block">
                  <span class="detail-label">工程细节</span>
                  <p class="detail-text">{{ part.engineeringDetail }}</p>
                </div>
                <div class="detail-block">
                  <span class="detail-label">剖面观察要点</span>
                  <p class="detail-text detail-text--tip">{{ part.cutawayTip }}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Group 3: Process Feed & Return Pumps (Collapsible) -->
        <section class="tree-group">
          <button
            type="button"
            class="group-toggle touch-target"
            :aria-expanded="pumpsExpanded"
            @click="pumpsExpanded = !pumpsExpanded"
          >
            <ChevronDown v-if="pumpsExpanded" :size="13" />
            <ChevronRight v-else :size="13" />
            <span class="group-title">工艺进料与回流泵组</span>
            <span class="group-badge tabular-nums">{{ PROCESS_PUMP_PARTS.length }}</span>
          </button>

          <div v-if="pumpsExpanded" class="part-list">
            <div
              v-for="part in PROCESS_PUMP_PARTS"
              :key="part.id"
              class="part-card"
              :class="{ 'is-selected': store.selectedPartId === part.id }"
            >
              <button
                type="button"
                class="part-row touch-target"
                @click="onPartClick(part)"
              >
                <span class="part-dot" />
                <span class="part-name">{{ part.name }}</span>
                <Crosshair :size="12" class="part-focus-icon" />
              </button>

              <div v-if="store.selectedPartId === part.id" class="part-detail">
                <p class="detail-text">{{ part.summary }}</p>
                <p class="detail-text detail-text--tip">{{ part.cutawayTip }}</p>
              </div>
            </div>
          </div>
        </section>

        <!-- Group 4: Simplified Auxiliary Mixing & Water Unit (Collapsed by default) -->
        <section class="tree-group tree-group--muted">
          <div class="group-toggle-row">
            <button
              type="button"
              class="group-toggle touch-target"
              :aria-expanded="auxExpanded"
              @click="auxExpanded = !auxExpanded"
            >
              <ChevronDown v-if="auxExpanded" :size="13" />
              <ChevronRight v-else :size="13" />
              <span class="group-title">辅助混合与供水（简略带过）</span>
            </button>
            <button
              type="button"
              class="aux-eye-btn"
              :title="store.layers.auxiliary ? '在 3D 场景中隐藏辅助混合单元' : '在 3D 场景中显示辅助混合单元'"
              @click="store.toggleLayer('auxiliary')"
            >
              <Eye v-if="store.layers.auxiliary" :size="13" />
              <EyeOff v-else :size="13" />
            </button>
          </div>

          <div v-if="auxExpanded" class="part-list">
            <div
              v-for="part in AUXILIARY_UNIT_PARTS"
              :key="part.id"
              class="part-card"
              :class="{ 'is-selected': store.selectedPartId === part.id }"
            >
              <button
                type="button"
                class="part-row touch-target"
                @click="onPartClick(part)"
              >
                <span class="part-dot" />
                <span class="part-name">{{ part.name }}</span>
              </button>
              <div v-if="store.selectedPartId === part.id" class="part-detail">
                <p class="detail-text">{{ part.summary }}</p>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Tab 2: 6 Technical Barriers (3D Linked Inspection) -->
      <div v-else class="drawer-body studio-scroll">
        <div class="barrier-intro">
          <span>点击壁垒卡片自动切换最佳剖面、定位 3D 核心部件并高亮讲解。</span>
          <button
            v-if="store.activeBarrierId"
            type="button"
            class="clear-barrier-btn"
            @click="store.activateBarrier(null)"
          >
            <X :size="11" />
            <span>退出聚焦</span>
          </button>
        </div>

        <div class="barrier-list">
          <article
            v-for="barrier in TECH_BARRIERS"
            :key="barrier.id"
            class="barrier-card"
            :class="{ 'is-active': store.activeBarrierId === barrier.id }"
          >
            <button
              type="button"
              class="barrier-head touch-target"
              @click="onBarrierClick(barrier.id)"
            >
              <span class="barrier-code tabular-nums">{{ barrier.code }}</span>
              <span class="barrier-title">{{ barrier.title }}</span>
              <span
                class="barrier-level"
                :class="barrier.level === '极高' ? 'barrier-level--high' : 'barrier-level--med'"
              >
                {{ barrier.level }}
              </span>
            </button>

            <div v-if="store.activeBarrierId === barrier.id" class="barrier-body">
              <div class="barrier-section">
                <span class="barrier-tag">通俗类比</span>
                <p>{{ barrier.analogy }}</p>
              </div>
              <div class="barrier-section">
                <span class="barrier-tag">为什么极难实现</span>
                <p>{{ barrier.whyHard }}</p>
              </div>
              <div class="barrier-section barrier-section--danger">
                <span class="barrier-tag">失控后果</span>
                <p>{{ barrier.consequence }}</p>
              </div>
              <div class="barrier-section barrier-section--solution">
                <span class="barrier-tag">工程破解方案</span>
                <p>{{ barrier.solution }}</p>
              </div>
            </div>
          </article>
        </div>
      </div>
    </aside>
  </Transition>

  <!-- Re-open floating tab when collapsed -->
  <button
    v-if="!store.leftPanelOpen"
    type="button"
    class="reopen-tab reopen-tab--left studio-surface touch-target"
    title="展开结构拆解与技术壁垒面板"
    @click="store.setLeftPanelOpen(true)"
  >
    <ChevronRight :size="15" />
    <span>结构</span>
  </button>
</template>

<style scoped>
.drawer-left {
  position: fixed;
  top: calc(var(--topbar-height) + 12px);
  left: 12px;
  bottom: 14px;
  width: var(--drawer-width);
  z-index: 20;
  border-radius: var(--radius-lg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px;
  border-bottom: 1px solid var(--border-hairline);
  flex-shrink: 0;
}

.tab-switch {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.18fr);
  gap: 2px;
  flex: 1;
  min-width: 0;
  padding: 2px;
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-muted);
  border: 1px solid var(--border-hairline);
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 5px;
  border: none;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    transform 140ms var(--ease-studio),
    background-color 150ms ease,
    color 150ms ease;
}

.tab-btn:hover {
  color: var(--text-primary);
}

.tab-btn.is-active {
  background-color: var(--bg-panel);
  color: var(--accent-primary);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}

.tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
  font-size: 10px;
  font-weight: 700;
  flex-shrink: 0;
}

.collapse-btn {
  width: 28px;
  min-height: 28px;
  flex-shrink: 0;
}

.drawer-body {
  flex: 1;
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tree-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.tree-group--muted {
  padding-top: 8px;
  border-top: 1px dashed var(--border-hairline);
}

.group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px;
}

.group-header--hero .group-title {
  color: var(--accent-primary);
}

.group-title {
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--text-secondary);
}

.group-badge {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--text-muted);
  background-color: var(--bg-panel-muted);
  padding: 1px 6px;
  border-radius: var(--radius-pill);
}

.group-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.group-toggle {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 5px 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms ease;
}

.group-toggle:hover {
  background-color: var(--bg-hover);
}

.aux-eye-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-sm);
  background-color: var(--bg-panel-subtle);
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
}

.aux-eye-btn:hover {
  color: var(--accent-primary);
  border-color: var(--border-accent);
}

.part-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.part-card {
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  transition:
    border-color 160ms ease,
    background-color 160ms ease;
}

.part-card.is-hovered {
  border-color: var(--border-accent);
}

.part-card.is-selected {
  border-color: var(--accent-primary);
  background-color: var(--bg-panel);
}

.part-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 7px;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: transform 140ms var(--ease-studio);
}

.part-row:active {
  transform: scale(0.99);
}

.part-idx {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--accent-primary);
  background-color: var(--accent-primary-soft);
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

.part-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--text-muted);
  flex-shrink: 0;
}

.part-card.is-selected .part-dot {
  background-color: var(--accent-primary);
}

.part-name {
  flex: 1;
  font-size: 11.5px;
  font-weight: 550;
  color: var(--text-primary);
  min-width: 0;
}

.part-focus-icon {
  color: var(--text-muted);
  opacity: 0.45;
  flex-shrink: 0;
}

.part-card.is-selected .part-focus-icon,
.part-row:hover .part-focus-icon {
  color: var(--accent-primary);
  opacity: 1;
}

.part-detail {
  padding: 0 10px 10px;
  border-top: 1px solid var(--border-hairline);
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 8px;
}

.detail-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-label {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-muted);
}

.detail-text {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.detail-text--tip {
  color: var(--accent-primary);
}

.detail-barriers {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding-top: 2px;
}

.barrier-link-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--accent-danger-border);
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 140ms var(--ease-studio);
}

.barrier-link-chip:active {
  transform: scale(0.95);
}

/* Tab 2: Technical Barriers */
.barrier-intro {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  border: 1px solid var(--border-hairline);
  font-size: 11px;
  color: var(--text-secondary);
}

.clear-barrier-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--accent-danger-border);
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.barrier-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.barrier-card {
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  overflow: hidden;
  transition: border-color 160ms ease, background-color 160ms ease;
}

.barrier-card.is-active {
  border-color: var(--accent-danger);
  background-color: var(--bg-panel);
}

.barrier-head {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  width: 100%;
  padding: 9px;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.barrier-code {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border-radius: 4px;
  background-color: var(--accent-danger);
  color: var(--text-inverse);
  font-size: 10.5px;
  font-weight: 700;
  flex-shrink: 0;
}

.barrier-title {
  flex: 1;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--text-primary);
}

.barrier-level {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.barrier-level--high {
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
}

.barrier-level--med {
  background-color: var(--accent-warn-soft);
  color: var(--accent-warn);
}

.barrier-body {
  padding: 8px 10px 10px;
  border-top: 1px solid var(--border-hairline);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.barrier-section {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-panel-subtle);
}

.barrier-section p {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.barrier-tag {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-primary);
}

.barrier-section--danger {
  background-color: var(--accent-danger-soft);
}

.barrier-section--danger .barrier-tag {
  color: var(--accent-danger);
}

.barrier-section--solution {
  background-color: var(--accent-ok-soft);
}

.barrier-section--solution .barrier-tag {
  color: var(--accent-ok);
}

/* Re-open floating tab */
.reopen-tab {
  position: fixed;
  top: calc(var(--topbar-height) + 14px);
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
  transition: transform 140ms var(--ease-studio), border-color 150ms ease;
}

.reopen-tab:hover {
  border-color: var(--accent-primary);
  color: var(--accent-primary);
}

.reopen-tab:active {
  transform: scale(0.96);
}

.reopen-tab--left {
  left: 12px;
}

@media (max-width: 900px) {
  .drawer-left {
    top: 108px;
    left: 8px;
    right: 8px;
    width: auto;
    bottom: 132px;
    max-width: 360px;
  }

  .reopen-tab--left {
    top: 110px;
  }
}
</style>
