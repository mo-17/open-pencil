import {
  BUSINESS_BOARD_CONFIG_SOURCE,
  BUSINESS_BOARD_STYLE_SOURCE
} from '#compiler/adapters/business-board/source'

import {
  BUSINESS_BOARD_PLUGIN_ID,
  BUSINESS_BOARD_MODULE_TYPE,
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
} from '@open-pencil/core/plugins'

import type { VueModuleAdapter } from './types'

export function buildOpenPencilBusinessBoardVueComponent(): string {
  return `<script setup lang="ts">
import {computed,ref,watch} from 'vue'
${BUSINESS_BOARD_CONFIG_SOURCE}
const props=defineProps<{config:BoardConfig;lang?:string}>()
const rows=ref<BoardRecord[]>(cloneBoardRows(props.config.records))
const view=ref(props.config.view)
const error=ref('')
watch(()=>JSON.stringify(props.config),()=>{rows.value=cloneBoardRows(props.config.records);view.value=props.config.view;error.value=''})
const copy=computed(()=>boardCopy(props.lang))
const money=(value:number)=>boardMoney(value,props.config.currency,props.lang)
function update(id:string,key:'title'|'owner'|'quantity'|'unitPriceCents'|'status',event:Event) {
 const input=event.target
 if(!(input instanceof HTMLInputElement||input instanceof HTMLSelectElement))return
 const value=input.value
 const numeric=key==='quantity'||key==='unitPriceCents'
 const next=numeric?boardNumber(value,key==='quantity'?10000:100000000):value
 if(next===undefined||(key==='title'&&(!value.trim()||value.length>120))||(key==='owner'&&value.length>80)) {
  error.value=props.lang?.startsWith('zh')?'请输入有效值：标题不能为空，数量为 0–10000 整数，单价为 0–100000000 分。':'Enter a valid value: title is required, quantity is an integer 0–10000, unit price is an integer 0–100000000 cents.';return
 }
 error.value='';rows.value=rows.value.map(row=>row.id===id?{...row,[key]:next}:row)
}
function add(){if(rows.value.length>=64)return;rows.value=[...rows.value,{id:crypto.randomUUID(),title:copy.value.newItem,owner:'',status:'todo',start:props.config.days[0]??'',end:props.config.days[0]??'',quantity:1,unitPriceCents:0}]}
function reset(){rows.value=cloneBoardRows(props.config.records);error.value=''}
</script>
<template>
 <div data-business-board="" :lang="lang" :style="{'--board-accent':config.accentColor}">
  <div data-board-content="">
  <h2>{{config.label}}</h2>
  <div data-board-toolbar="" role="group" :aria-label="config.label"><button v-for="(item,i) in boardViews" :key="item" type="button" :aria-pressed="view===item" @click="view=item">{{copy.views[i]}}</button></div>
  <p data-board-hint="">{{copy.local}}</p><p v-if="error" role="alert">{{error}}</p>
  <div data-board-scroll="">
  <template v-if="view==='table'"><table :aria-label="config.label"><thead><tr><th v-for="(label,i) in [copy.item,copy.owner,copy.quantity,copy.price,copy.amount,copy.statuses.join(' / '),copy.remove]" :key="i" scope="col">{{label}}</th></tr></thead><tbody>
   <tr v-for="row in rows" :key="row.id" :data-board-row="row.id">
    <td><input v-if="config.editable" :aria-label="copy.item+' '+row.id" :value="row.title" :maxlength="120" @input="update(row.id,'title',$event)"/><template v-else>{{row.title}}</template></td>
    <td><input v-if="config.editable" :aria-label="copy.owner+' '+row.id" :value="row.owner" :maxlength="80" @input="update(row.id,'owner',$event)"/><template v-else>{{row.owner}}</template></td>
    <td><input v-if="config.editable" :aria-label="copy.quantity+' '+row.id" type="number" :min="0" :max="10000" :step="1" :value="row.quantity" @input="update(row.id,'quantity',$event)"/><template v-else>{{row.quantity}}</template></td>
    <td><input v-if="config.editable" :aria-label="copy.price+' '+row.id" type="number" :min="0" :max="100000000" :step="1" :value="row.unitPriceCents" @input="update(row.id,'unitPriceCents',$event)"/><template v-else>{{money(row.unitPriceCents)}}</template></td>
    <td>{{money(row.quantity*row.unitPriceCents)}}</td>
    <td><select :aria-label="row.title+' status'" :disabled="!config.editable" :value="row.status" @change="update(row.id,'status',$event)"><option v-for="(status,i) in boardStatuses" :key="status" :value="status">{{copy.statuses[i]}}</option></select></td>
    <td><button v-if="config.editable" type="button" :aria-label="copy.remove+' '+row.title" @click="rows=rows.filter(item=>item.id!==row.id)">{{copy.remove}}</button></td>
   </tr>
  </tbody></table><output data-board-total="" aria-live="polite">{{copy.total}}: {{money(boardTotal(rows))}}</output></template>
  <div v-if="view==='kanban'" data-board-kanban=""><section v-for="(status,i) in boardStatuses" :key="status" data-board-column="" :aria-label="copy.statuses[i]"><h3>{{copy.statuses[i]}} · {{rows.filter(row=>row.status===status).length}}</h3><article v-for="row in rows.filter(row=>row.status===status)" :key="row.id"><strong>{{row.title}}</strong><p>{{row.owner}}</p><p>{{row.start}} → {{row.end}}</p><select :aria-label="row.title+' status'" :disabled="!config.editable" :value="row.status" @change="update(row.id,'status',$event)"><option v-for="(s,j) in boardStatuses" :key="s" :value="s">{{copy.statuses[j]}}</option></select></article></section></div>
  <template v-if="view==='calendar'"><p>{{copy.schedule}}: {{config.days[0]}} → {{config.days.at(-1)}}</p><div data-board-calendar=""><section v-for="day in config.days" :key="day" data-board-day="" :aria-label="day"><time :datetime="day">{{day}}</time><span v-for="row in rows.filter(row=>row.start<=day&&row.end>=day)" :key="row.id" data-board-event="">{{row.title}}</span></section></div></template>
  <div v-if="view==='gantt'" data-board-gantt=""><div data-board-gantt-row=""><strong>{{copy.item}}</strong><div data-board-track=""><time v-for="day in config.days" :key="day" data-board-date="" :datetime="day">{{day.substring(5)}}</time></div></div><div v-for="row in rows" :key="row.id" data-board-gantt-row=""><span>{{row.title}}<small> · {{row.start}} → {{row.end}}</small></span><div data-board-track=""><span v-if="boardBar(row,config.days)" data-board-bar="" role="img" :aria-label="row.title+' '+row.start+' '+row.end" :style="boardBar(row,config.days)"/><small v-else style="grid-column:1 / -1">{{copy.outside}}</small></div></div></div>
  </div><p v-if="!rows.length" role="status">{{copy.empty}}</p>
  <div v-if="config.editable" data-board-toolbar=""><button type="button" :disabled="rows.length>=64" @click="add">{{copy.add}}</button><button type="button" @click="reset">{{copy.reset}}</button><span data-board-hint="">{{rows.length}}/64 · {{copy.limit}}</span></div>
  </div>
  <slot/>
 </div>
</template>
<style>${BUSINESS_BOARD_STYLE_SOURCE}</style>`
}
export const BUSINESS_BOARD_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  pluginId: BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  componentName: 'OpenPencilBusinessBoard',
  runtimePath: 'src/__openpencil_business_board.vue',
  importPath: '../__openpencil_business_board.vue',
  buildRuntime: buildOpenPencilBusinessBoardVueComponent
})
export const MARKETPLACE_BUSINESS_BOARD_VUE_MODULE_ADAPTER: VueModuleAdapter = Object.freeze({
  ...BUSINESS_BOARD_VUE_MODULE_ADAPTER,
  pluginId: MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  componentName: 'OpenPencilMarketplaceBusinessBoard',
  runtimePath: 'src/__openpencil_marketplace_business_board.vue',
  importPath: '../__openpencil_marketplace_business_board.vue'
})
