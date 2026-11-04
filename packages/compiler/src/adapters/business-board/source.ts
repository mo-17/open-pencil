export const BUSINESS_BOARD_CONFIG_SOURCE = `interface BoardRecord {
 id:string;title:string;owner:string;status:'todo'|'doing'|'done';start:string;end:string;quantity:number;unitPriceCents:number
}
interface BoardConfig {
 label:string;startDate:string;view:'table'|'kanban'|'calendar'|'gantt';currency:'CNY'|'USD';editable:boolean;accentColor:string;records:readonly BoardRecord[];days:readonly string[]
}
function boardCopy(lang?:string) {
 const zh=lang?.startsWith('zh')
 return zh ? {views:['明细表','看板','排期日历','甘特图'],statuses:['待处理','进行中','已完成'],item:'项目 / 商品',owner:'负责人',quantity:'数量',price:'单价（分）',amount:'金额',total:'合计',add:'添加记录',remove:'移除',empty:'暂无记录',local:'本地工作区 · 修改仅保留在当前页面，业务提交请使用业务表单。',limit:'最多 64 条记录',reset:'还原设计数据',schedule:'排期范围',outside:'超出当前四周排期',newItem:'新记录'} : {views:['Line items','Kanban','Calendar','Gantt'],statuses:['To do','In progress','Done'],item:'Item',owner:'Owner',quantity:'Quantity',price:'Unit price (cents)',amount:'Amount',total:'Total',add:'Add record',remove:'Remove',empty:'No records',local:'Local workspace · Edits last for this mounted page. Use business forms for server submission.',limit:'Up to 64 records',reset:'Reset to design data',schedule:'Schedule range',outside:'Outside the four-week schedule',newItem:'New record'}
}
const boardViews=['table','kanban','calendar','gantt'] as const
const boardStatuses=['todo','doing','done'] as const
function cloneBoardRows(rows:readonly BoardRecord[]):BoardRecord[] {return rows.map(row=>({...row}))}
function boardMoney(value:number,currency:string,lang?:string) {return new Intl.NumberFormat(lang?.startsWith('zh')?'zh-CN':'en-US',{style:'currency',currency}).format(value/100)}
function boardTotal(rows:readonly BoardRecord[]) {return rows.reduce((sum,row)=>sum+row.quantity*row.unitPriceCents,0)}
function boardBar(row:BoardRecord,days:readonly string[]) {
 const first=days.findIndex(day=>day>=row.start),after=days.findIndex(day=>day>row.end)
 const last=after===-1?days.length-1:after-1
 return first!==-1&&last>=first?{gridColumn:(first+1)+' / '+(last+2)}:undefined
}
function boardNumber(value:string,max:number) {if(!/^\\d+$/.test(value))return undefined;const n=Number(value);return Number.isSafeInteger(n)&&n<=max?n:undefined}
`
export const BUSINESS_BOARD_STYLE_SOURCE = `
[data-business-board]{box-sizing:border-box;min-width:0;max-width:100%;padding:20px;color:#172b4d;background:white;font:14px/1.5 Inter,system-ui,sans-serif;overflow:auto;border:1px solid #e2e8f0;border-radius:12px}
[data-business-board] > [data-board-content] *{box-sizing:border-box}
[data-business-board] > [data-board-content] h2{margin:0 0 12px;font-size:22px}
[data-business-board] > [data-board-content] button,[data-business-board] > [data-board-content] input,[data-business-board] > [data-board-content] select{font:inherit;color:inherit;min-height:40px;border:1px solid #cbd5e1;border-radius:6px;background:white;padding:6px 10px;max-width:100%}
[data-business-board] > [data-board-content] button{cursor:pointer}
[data-business-board] > [data-board-content] button:disabled{cursor:default;opacity:.5}
[data-business-board] > [data-board-content] :focus-visible{outline:3px solid var(--board-accent);outline-offset:2px}
[data-business-board] > [data-board-content] [data-board-toolbar]{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
[data-business-board] > [data-board-content] [aria-pressed=true]{color:white;background:var(--board-accent);border-color:var(--board-accent)}
[data-business-board] > [data-board-content] [data-board-hint]{font-size:12px;color:#64748b;margin:10px 0}
[data-business-board] > [data-board-content] [data-board-scroll]{overflow:auto;max-width:100%}
[data-business-board] > [data-board-content] table{width:100%;border-collapse:collapse;min-width:780px;text-align:left}
[data-business-board] > [data-board-content] th,[data-business-board] > [data-board-content] td{padding:10px;border-bottom:1px solid #e2e8f0}
[data-business-board] > [data-board-content] th{background:#f8fafc}
[data-business-board] > [data-board-content] td input{width:110px}
[data-business-board] > [data-board-content] td:first-child input{width:210px}
[data-business-board] > [data-board-content] [data-board-total]{display:block;text-align:right;padding:16px;color:var(--board-accent);font-size:18px}
[data-business-board] > [data-board-content] [data-board-kanban]{display:grid;grid-template-columns:repeat(3,minmax(230px,1fr));gap:12px;min-width:720px}
[data-business-board] > [data-board-content] [data-board-column]{padding:12px;background:#f8fafc;border-radius:8px}
[data-business-board] > [data-board-content] h3{font-size:14px;margin:0 0 12px}
[data-business-board] > [data-board-content] article{border:1px solid #e2e8f0;border-radius:8px;background:white;padding:14px;margin-bottom:10px}
[data-business-board] > [data-board-content] article strong{display:block;overflow-wrap:anywhere}
[data-business-board] > [data-board-content] article p{color:#64748b;font-size:12px;margin:8px 0}
[data-business-board] > [data-board-content] article select{width:100%}
[data-business-board] > [data-board-content] [data-board-calendar]{display:grid;grid-template-columns:repeat(7,minmax(120px,1fr));gap:4px;min-width:860px}
[data-business-board] > [data-board-content] [data-board-day]{background:#f8fafc;min-height:112px;padding:8px;border:1px solid #e2e8f0;border-radius:6px}
[data-business-board] > [data-board-content] [data-board-event]{display:block;background:#dbeafe;border-radius:4px;margin-top:6px;padding:4px;overflow-wrap:anywhere;font-size:12px}
[data-business-board] > [data-board-content] [data-board-gantt]{min-width:940px}
[data-business-board] > [data-board-content] [data-board-gantt-row]{display:grid;grid-template-columns:210px 1fr;align-items:center;border-bottom:1px solid #e2e8f0;min-height:48px;gap:12px}
[data-business-board] > [data-board-content] [data-board-track]{display:grid;grid-template-columns:repeat(28,minmax(0,1fr));background:repeating-linear-gradient(to right,#f8fafc 0, #f8fafc calc(100% / 28 - 1px),#e2e8f0 calc(100% / 28 - 1px),#e2e8f0 calc(100% / 28));min-height:36px;align-items:center}
[data-business-board] > [data-board-content] [data-board-bar]{background:var(--board-accent);height:26px;border-radius:4px}
[data-business-board] > [data-board-content] [data-board-date]{font-size:10px;writing-mode:vertical-rl;padding:4px 0}
`
