<script setup lang="ts">
import {
  AlertTriangle,
  Check,
  Flame,
  Gauge,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Wind,
  X,
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import {
  CONTROL_PARAM_LIST,
  createDefaultControls,
  toBinaryEnum,
  validateControlDraft,
} from '@/core/paramSchema'
import type { ControlSetpoints, ControlTagId, FaultType } from '@/core/tags'
import { usePlantStore } from '@/stores/plantStore'

const emit = defineEmits<{
  (e: 'close'): void
}>()

const store = usePlantStore()
const liveControls = computed(() => store.liveSnapshot?.controls ?? createDefaultControls())
const effectiveControls = computed(() => store.snapshot?.effectiveControls)
const activeFault = computed(() => store.snapshot?.activeFault ?? 'NONE')
const activeRamps = computed(() => store.snapshot?.activeRamps ?? [])

// 本地编辑草稿：彻底取消滑块 @input 立即写入，且实时遥测刷新严禁覆盖未提交编辑
const draft = ref<ControlSetpoints>({ ...liveControls.value })
const isDirty = ref(false)
const rampDurationSec = ref<0 | 10 | 30>(0)
const submitFeedback = ref<string | null>(null)

watch(
  liveControls,
  (next) => {
    if (!isDirty.value) {
      draft.value = { ...next }
    }
  },
  { deep: true },
)

const numericControls = computed(() => CONTROL_PARAM_LIST.filter((p) => p.valueType === 'number'))

const validation = computed(() => validateControlDraft(draft.value))

const dirtyCount = computed(() => {
  let count = 0
  for (const p of CONTROL_PARAM_LIST) {
    const id = p.id as ControlTagId
    if (Math.abs(draft.value[id] - liveControls.value[id]) > 1e-6) {
      count++
    }
  }
  return count
})

const faults: { id: FaultType; label: string }[] = [
  { id: 'NONE', label: '正常工况' },
  { id: 'LOW_LEVEL_DRY_RUN', label: '低液位防干转' },
  { id: 'VACUUM_LOSS', label: '真空泄漏' },
  { id: 'JACKET_OVERHEAT', label: '夹套超温泄压' },
  { id: 'OFFSPEC_ACID', label: '成品酸价超标' },
]

const rampOptions: { sec: 0 | 10 | 30; label: string }[] = [
  { sec: 0, label: '立即 0s' },
  { sec: 10, label: '斜坡 10s' },
  { sec: 30, label: '斜坡 30s' },
]

function onDraftNumeric(id: ControlTagId, event: Event): void {
  const val = Number((event.target as HTMLInputElement).value)
  draft.value = { ...draft.value, [id]: val }
  isDirty.value = true
  submitFeedback.value = null
}

function onToggleEnumDraft(id: 'SP_RECYCLE_ENZYME' | 'SP_OFFSPEC_RETURN'): void {
  const nextVal = toBinaryEnum(draft.value[id] === 1 ? 0 : 1)
  draft.value = { ...draft.value, [id]: nextVal }
  isDirty.value = true
  submitFeedback.value = null
}

function onDiscardDraft(): void {
  draft.value = { ...liveControls.value }
  isDirty.value = false
  submitFeedback.value = null
}

function onPreviewWhatIf(): void {
  if (!validation.value.valid) {
    submitFeedback.value = Object.values(validation.value.errors)[0] ?? '参数越界无法预演'
    return
  }
  store.openWhatIfPreview({ ...draft.value }, rampDurationSec.value)
}

function onSubmitDraft(): void {
  const res = store.submitControlDraft({ ...draft.value }, rampDurationSec.value)
  if (res.ok) {
    isDirty.value = false
    submitFeedback.value =
      rampDurationSec.value > 0
        ? `已下发（${rampDurationSec.value}s 线性斜坡执行中）`
        : '设定值已安全下发'
  } else if (res.needsConfirmation) {
    submitFeedback.value = '请在弹窗中完成 PLC 写入人工二次确认'
  } else if (res.reason) {
    submitFeedback.value = res.reason
  }
}

function isTagLimitedByInterlock(id: ControlTagId): boolean {
  if (!effectiveControls.value) return false
  if (id === 'SP_HOMOGENIZER_RPM') {
    return (
      liveControls.value.SP_HOMOGENIZER_RPM > 0 &&
      effectiveControls.value.SP_HOMOGENIZER_RPM < liveControls.value.SP_HOMOGENIZER_RPM - 1
    )
  }
  if (id === 'SP_FEED_VALVE') {
    return (
      liveControls.value.SP_FEED_VALVE > 0 &&
      effectiveControls.value.SP_FEED_VALVE < liveControls.value.SP_FEED_VALVE - 1
    )
  }
  return false
}

function onClose(): void {
  store.setShowLeftPanel(false)
  emit('close')
}
</script>

<template>
  <aside class="control-drawer panel-card" aria-label="工艺参数安全中控抽屉">
    <div class="drawer-head">
      <div class="section-head">
        <SlidersHorizontal :size="15" />
        <span>安全工艺中控</span>
        <span v-if="dirtyCount > 0" class="draft-pill">草稿 {{ dirtyCount }} 项</span>
      </div>
      <button class="close-btn" title="收起控制抽屉" aria-label="收起控制抽屉" @click="onClose">
        <X :size="14" />
      </button>
    </div>

    <div v-if="store.isPlaybackActive" class="readonly-banner">
      当前处于历史回放只读模式，已锁定所有控制下发与故障注入。
    </div>

    <!-- 数值设定草稿列表（单源 paramSchema 驱动 normal / allowed 双边界） -->
    <div class="slider-list">
      <div
        v-for="p in numericControls"
        :key="p.id"
        class="slider-item"
        :class="{
          warn: validation.perTag[p.id as ControlTagId]?.level === 'normal_warning',
          error: validation.perTag[p.id as ControlTagId]?.level === 'allowed_error',
        }"
      >
        <div class="slider-meta">
          <span class="slider-label">{{ p.label }}</span>
          <div class="val-group">
            <span v-if="Math.abs(draft[p.id as ControlTagId] - liveControls[p.id as ControlTagId]) > 1e-6" class="live-old">
              {{ liveControls[p.id as ControlTagId] }} →
            </span>
            <span class="slider-val">
              {{ draft[p.id as ControlTagId] }} <small>{{ p.unit }}</small>
            </span>
          </div>
        </div>

        <input
          type="range"
          :min="p.allowed[0]"
          :max="p.allowed[1]"
          :step="p.step"
          :value="draft[p.id as ControlTagId]"
          :disabled="store.isPlaybackActive"
          @input="onDraftNumeric(p.id as ControlTagId, $event)"
        />

        <div class="meta-foot">
          <span class="plc-addr">
            {{ p.plcAddress }} · 常用 {{ p.normal[0] }}~{{ p.normal[1] }}
          </span>
          <span
            v-if="isTagLimitedByInterlock(p.id as ControlTagId)"
            class="interlock-tag"
          >
            联锁限幅: {{ effectiveControls?.[p.id as 'SP_HOMOGENIZER_RPM' | 'SP_FEED_VALVE'] }}
          </span>
        </div>

        <div
          v-if="validation.perTag[p.id as ControlTagId]?.message"
          class="val-msg"
          :class="validation.perTag[p.id as ControlTagId]?.level"
        >
          {{ validation.perTag[p.id as ControlTagId]?.message }}
        </div>
      </div>

      <!-- 枚举开关草稿（禁止插值，整数 0/1 编码） -->
      <div class="toggle-grid">
        <button
          class="btn toggle-btn"
          :class="{ 'btn-primary': draft.SP_RECYCLE_ENZYME === 1 }"
          :disabled="store.isPlaybackActive"
          @click="onToggleEnumDraft('SP_RECYCLE_ENZYME')"
        >
          <RefreshCw :size="14" />
          <span>甘油-酶套用回流 ({{ draft.SP_RECYCLE_ENZYME === 1 ? '开' : '关' }})</span>
        </button>

        <button
          class="btn toggle-btn"
          :class="{ 'btn-danger active': draft.SP_OFFSPEC_RETURN === 1 || store.snapshot?.interlocks.offspecDiverted }"
          :disabled="store.isPlaybackActive"
          @click="onToggleEnumDraft('SP_OFFSPEC_RETURN')"
        >
          <Wind :size="14" />
          <span>不合格油回流 ({{ draft.SP_OFFSPEC_RETURN === 1 ? '强制' : '自动' }})</span>
        </button>
      </div>

      <!-- Ramp 斜坡执行模式 -->
      <div class="ramp-row">
        <span class="ramp-lbl">执行模式</span>
        <div class="ramp-seg">
          <button
            v-for="opt in rampOptions"
            :key="opt.sec"
            class="mini-seg"
            :class="{ active: rampDurationSec === opt.sec }"
            :disabled="store.isPlaybackActive"
            @click="rampDurationSec = opt.sec"
          >
            {{ opt.label }}
          </button>
        </div>
      </div>

      <!-- 进行中的 Ramp 渐变进度提示 -->
      <div v-if="activeRamps.length > 0" class="active-ramps">
        <div v-for="r in activeRamps" :key="r.tagId" class="ramp-chip">
          <span class="mono">{{ r.tagId }}</span>
          <span>
            {{
              (
                r.startValue +
                (r.targetValue - r.startValue) *
                  Math.min(1, r.durationSec > 0 ? r.elapsedSec / r.durationSec : 1)
              ).toFixed(1)
            }}
            → {{ r.targetValue }}
          </span>
          <span class="muted">
            ({{ Math.round(Math.min(1, r.durationSec > 0 ? r.elapsedSec / r.durationSec : 1) * 100) }}%)
          </span>
        </div>
      </div>

      <!-- 预演未来 5 min + 确认下发 + 放弃草稿 -->
      <div class="action-row">
        <button
          class="btn btn-accent flex-1"
          :disabled="store.isPlaybackActive || !validation.valid"
          title="在独立克隆沙箱中推演未来 5 分钟曲线与联锁风险，不污染主时钟"
          @click="onPreviewWhatIf"
        >
          <Sparkles :size="14" />
          <span>预演未来 5 min</span>
        </button>
      </div>

      <div class="action-row">
        <button
          class="btn btn-primary flex-1"
          :disabled="store.isPlaybackActive || !validation.valid || dirtyCount === 0"
          @click="onSubmitDraft"
        >
          <Check :size="14" />
          <span>{{ store.dataSourceMode === 'websocket' ? '校验并写入 PLC' : '确认下发' }}</span>
        </button>
        <button
          class="btn"
          :disabled="dirtyCount === 0"
          title="撤销未提交草稿"
          @click="onDiscardDraft"
        >
          <RotateCcw :size="13" />
        </button>
      </div>

      <div v-if="submitFeedback" class="feedback-line">{{ submitFeedback }}</div>
    </div>

    <div class="divider" />

    <div class="section-head">
      <AlertTriangle :size="15" />
      <span>联锁与故障注入</span>
    </div>

    <div class="fault-grid">
      <button
        v-for="f in faults"
        :key="f.id"
        class="btn fault-btn"
        :class="{
          'btn-primary': f.id === 'NONE' && activeFault === 'NONE',
          'btn-danger': f.id !== 'NONE',
          active: f.id !== 'NONE' && activeFault === f.id,
        }"
        :disabled="store.isPlaybackActive"
        @click="store.injectFault(f.id)"
      >
        <Flame v-if="f.id === 'JACKET_OVERHEAT'" :size="13" />
        <Gauge v-else-if="f.id !== 'NONE'" :size="13" />
        <span>{{ f.label }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.control-drawer {
  position: fixed;
  top: 70px;
  left: 14px;
  bottom: 14px;
  width: 294px;
  z-index: 19;
  padding: 12px 13px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.draft-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-amber-soft);
  border: 1px solid var(--accent-amber-border);
  color: var(--accent-amber);
  font-size: 10.5px;
  font-weight: 600;
}

.readonly-banner {
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: var(--accent-amber-soft);
  border: 1px solid var(--accent-amber-border);
  color: var(--accent-amber);
  font-size: 11.5px;
  line-height: 1.4;
}

.slider-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.slider-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
}

.slider-item.warn {
  border-color: var(--accent-amber-border);
}

.slider-item.error {
  border-color: var(--accent-red-border);
  background: var(--accent-red-soft);
}

.slider-meta {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 12px;
}

.slider-label {
  color: var(--text-secondary);
}

.val-group {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}

.live-old {
  font-size: 10.5px;
  color: var(--accent-amber);
  font-variant-numeric: tabular-nums;
}

.slider-val {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--text-primary);
}

.slider-val small {
  color: var(--text-muted);
  font-weight: 400;
}

.meta-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
}

.plc-addr {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 9.8px;
  color: var(--text-muted);
}

.interlock-tag {
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-red);
}

.val-msg {
  font-size: 10.5px;
  line-height: 1.35;
}

.val-msg.normal_warning {
  color: var(--accent-amber);
}

.val-msg.allowed_error {
  color: var(--accent-red);
  font-weight: 600;
}

.toggle-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 5px;
}

.toggle-btn {
  justify-content: flex-start;
  font-size: 12px;
}

.ramp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ramp-lbl {
  font-size: 11.5px;
  color: var(--text-secondary);
  white-space: nowrap;
}

.ramp-seg {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  flex: 1;
}

.mini-seg {
  min-height: 26px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface-solid);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
}

.mini-seg.active {
  background: var(--accent-blue);
  border-color: var(--accent-blue);
  color: #ffffff;
}

.active-ramps {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ramp-chip {
  display: flex;
  justify-content: space-between;
  padding: 4px 7px;
  border-radius: 6px;
  background: var(--accent-blue-soft);
  border: 1px solid var(--accent-blue-border);
  font-size: 11px;
  color: var(--accent-cyan);
}

.action-row {
  display: flex;
  gap: 6px;
}

.flex-1 {
  flex: 1;
}

.feedback-line {
  font-size: 11px;
  color: var(--accent-cyan);
  line-height: 1.35;
}

.divider {
  height: 1px;
  background: var(--border-subtle);
  margin: 2px 0;
}

.fault-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}

.fault-btn {
  font-size: 11.5px;
  padding: 0 7px;
}

.fault-btn:first-child {
  grid-column: span 2;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}

.muted {
  color: var(--text-muted);
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
