<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import {
  BUSINESS_BOARD_RECORD_LIMIT,
  parseBusinessBoardConfig,
  type BusinessBoardRecord
} from '@open-pencil/core/plugins'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/scene-graph/random'
import { useI18n } from '@open-pencil/vue'

import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

const { config } = defineProps<{ config: JSONObject }>()
const emit = defineEmits<{ commit: [rows: BusinessBoardRecord[]] }>()
const { locale } = useI18n()
const zh = computed(() => locale.value === 'zh-CN')
const copy = computed(() =>
  zh.value
    ? {
        select: '选择记录',
        title: '项目 / 商品名称',
        owner: '负责人 / 规格',
        status: '状态',
        start: '开始日期',
        end: '结束日期',
        quantity: '数量（0–10000 整数）',
        price: '单价（整数分）',
        add: '添加记录',
        remove: '移除当前记录',
        apply: '应用记录',
        newItem: '新记录',
        hint: '在这里编辑设计数据并点击应用。运行时编辑仅保留在当前页面；不会自动提交至后端。',
        invalid: '记录校验失败',
        statuses: ['待处理', '进行中', '已完成']
      }
    : {
        select: 'Select record',
        title: 'Item name',
        owner: 'Owner / specification',
        status: 'Status',
        start: 'Start date',
        end: 'End date',
        quantity: 'Quantity (integer 0–10000)',
        price: 'Unit price (integer cents)',
        add: 'Add record',
        remove: 'Remove current record',
        apply: 'Apply records',
        newItem: 'New record',
        hint: 'Edit design data and apply it. Runtime edits last for the mounted page and do not submit to a server.',
        invalid: 'Invalid record',
        statuses: ['To do', 'In progress', 'Done']
      }
)
function initialRecords(): BusinessBoardRecord[] {
  const parsed = parseBusinessBoardConfig(config)
  return parsed.ok ? structuredClone(parsed.config.records) : []
}
const rows = ref(initialRecords())
const selected = ref(rows.value[0]?.id ?? '')
const error = ref('')
const row = computed(() => rows.value.find((item) => item.id === selected.value))
watch(
  () => config,
  () => {
    rows.value = initialRecords()
    if (!rows.value.some((item) => item.id === selected.value))
      selected.value = rows.value[0]?.id ?? ''
    error.value = ''
  },
  { deep: true }
)
function add(): void {
  if (rows.value.length >= BUSINESS_BOARD_RECORD_LIMIT) return
  const start = typeof config.startDate === 'string' ? config.startDate : '2026-10-26'
  const item: BusinessBoardRecord = {
    id: `item-${randomHex(8)}`,
    title: copy.value.newItem,
    owner: '',
    status: 'todo',
    start,
    end: start,
    quantity: 1,
    unitPriceCents: 0
  }
  rows.value.push(item)
  selected.value = item.id
}
function remove(): void {
  rows.value = rows.value.filter((item) => item.id !== selected.value)
  selected.value = rows.value[0]?.id ?? ''
}
function number(key: 'quantity' | 'unitPriceCents', value: string | number): void {
  if (row.value) row.value[key] = String(value).trim() ? Number(value) : Number.NaN
}
function apply(): void {
  const parsed = parseBusinessBoardConfig({ ...config, records: rows.value })
  if (!parsed.ok) {
    error.value = parsed.reason
    return
  }
  error.value = ''
  emit('commit', parsed.config.records)
}
</script>

<template>
  <section class="flex flex-col gap-2 rounded border border-border p-2" :aria-label="copy.select">
    <p class="text-[0.625rem] leading-relaxed text-muted">{{ copy.hint }}</p>
    <AppSelect
      v-model="selected"
      :label="copy.select"
      :options="
        rows.map((item, index) => ({ value: item.id, label: `${index + 1} · ${item.title}` }))
      "
    />
    <template v-if="row">
      <label class="text-[0.625rem] text-muted"
        >{{ copy.title }}<AppInput v-model="row.title" :aria-label="copy.title" :maxlength="120"
      /></label>
      <label class="text-[0.625rem] text-muted"
        >{{ copy.owner }}<AppInput v-model="row.owner" :aria-label="copy.owner" :maxlength="80"
      /></label>
      <AppSelect
        v-model="row.status"
        :label="copy.status"
        :options="
          ['todo', 'doing', 'done'].map((status, index) => ({
            value: status,
            label: copy.statuses[index] ?? status
          }))
        "
      />
      <label class="text-[0.625rem] text-muted"
        >{{ copy.start }}<AppInput v-model="row.start" type="date" :aria-label="copy.start"
      /></label>
      <label class="text-[0.625rem] text-muted"
        >{{ copy.end }}<AppInput v-model="row.end" type="date" :aria-label="copy.end"
      /></label>
      <label class="text-[0.625rem] text-muted"
        >{{ copy.quantity
        }}<AppInput
          type="number"
          :model-value="String(row.quantity)"
          :min="0"
          :max="10000"
          :step="1"
          :aria-label="copy.quantity"
          @update:model-value="number('quantity', $event)"
      /></label>
      <label class="text-[0.625rem] text-muted"
        >{{ copy.price
        }}<AppInput
          type="number"
          :model-value="String(row.unitPriceCents)"
          :min="0"
          :max="100000000"
          :step="1"
          :aria-label="copy.price"
          @update:model-value="number('unitPriceCents', $event)"
      /></label>
    </template>
    <AppAlert v-if="error" :heading="copy.invalid" :description="error" tone="error" />
    <div class="flex flex-wrap gap-2">
      <AppButton
        variant="outline"
        size="xs"
        :disabled="rows.length >= BUSINESS_BOARD_RECORD_LIMIT"
        @click="add"
        >{{ copy.add }}</AppButton
      >
      <AppButton variant="outline" size="xs" :disabled="!row" @click="remove">{{
        copy.remove
      }}</AppButton>
      <AppButton size="xs" @click="apply">{{ copy.apply }}</AppButton>
    </div>
    <p class="text-[0.625rem] text-muted">{{ rows.length }} / {{ BUSINESS_BOARD_RECORD_LIMIT }}</p>
  </section>
</template>
