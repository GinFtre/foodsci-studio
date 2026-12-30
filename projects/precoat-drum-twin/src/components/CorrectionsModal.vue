<script setup lang="ts">
import { ArrowUpRight, FileCheck2, X } from 'lucide-vue-next'
import { ENGINEERING_CORRECTIONS, type ProcessStageId } from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const store = usePlantStore()

function closeModal(): void {
  store.setCorrectionsModalOpen(false)
}

function demonstrateStage(stageId: ProcessStageId): void {
  store.setStage(stageId)
  store.setCorrectionsModalOpen(false)
}
</script>

<template>
  <Transition name="modal-fade">
    <div
      v-if="store.correctionsModalOpen"
      class="modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="corrections-title"
      @click.self="closeModal"
    >
      <div class="modal-card studio-surface">
        <div class="modal-head">
          <div class="modal-head__title">
            <FileCheck2 :size="16" class="head-icon" />
            <div>
              <h2 id="corrections-title">原纸质图纸 5 处关键工程纠错与联锁补全</h2>
              <p class="modal-sub">全部 5 处纠错已硬编码写入仿真状态机与 3D 管网流向规则</p>
            </div>
          </div>
          <button
            type="button"
            class="studio-btn studio-btn--icon"
            aria-label="关闭弹窗"
            @click="closeModal"
          >
            <X :size="15" />
          </button>
        </div>

        <div class="modal-body studio-scroll">
          <article
            v-for="item in ENGINEERING_CORRECTIONS"
            :key="item.id"
            class="corr-card"
          >
            <div class="corr-top">
              <span class="corr-idx tabular-nums">#{{ item.index }}</span>
              <span class="corr-severity">{{ item.severity }}</span>
              <h3 class="corr-title">{{ item.title }}</h3>
              <button
                type="button"
                class="studio-btn studio-btn--soft corr-demo-btn"
                @click="demonstrateStage(item.recommendedStage)"
              >
                <span>定位工况</span>
                <ArrowUpRight :size="12" />
              </button>
            </div>

            <div class="corr-grid">
              <div class="corr-box">
                <span class="corr-label">原图文字 / 问题</span>
                <p>{{ item.originalText }}</p>
                <p class="corr-issue">{{ item.issue }}</p>
              </div>
              <div class="corr-box corr-box--fix">
                <span class="corr-label">数字孪生纠错方案</span>
                <p>{{ item.fix }}</p>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.modal-scrim {
  position: fixed;
  inset: 0;
  z-index: 60;
  background-color: var(--scrim-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal-card {
  width: min(760px, 100%);
  max-height: min(82vh, 720px);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-hairline);
}

.modal-head__title {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.head-icon {
  color: var(--accent-primary);
  margin-top: 2px;
  flex-shrink: 0;
}

.modal-head h2 {
  font-size: 14.5px;
  font-weight: 700;
  color: var(--text-primary);
}

.modal-sub {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 2px;
}

.modal-body {
  flex: 1;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.corr-card {
  border: 1px solid var(--border-hairline);
  border-radius: var(--radius-md);
  background-color: var(--bg-panel-subtle);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.corr-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.corr-idx {
  padding: 1px 6px;
  border-radius: 4px;
  background-color: var(--accent-danger);
  color: var(--text-inverse);
  font-size: 11px;
  font-weight: 700;
}

.corr-severity {
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background-color: var(--accent-danger-soft);
  color: var(--accent-danger);
  font-size: 10.5px;
  font-weight: 600;
}

.corr-title {
  flex: 1;
  font-size: 12.5px;
  font-weight: 650;
  color: var(--text-primary);
  min-width: 180px;
}

.corr-demo-btn {
  min-height: 26px;
  padding: 0 8px;
  font-size: 11px;
}

.corr-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.corr-box {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-panel);
  border: 1px solid var(--border-hairline);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.corr-box--fix {
  background-color: var(--accent-ok-soft);
  border-color: var(--accent-ok-border);
}

.corr-label {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-muted);
}

.corr-box--fix .corr-label {
  color: var(--accent-ok);
}

.corr-issue {
  color: var(--accent-danger);
}

@media (max-width: 720px) {
  .corr-grid {
    grid-template-columns: 1fr;
  }
}
</style>
