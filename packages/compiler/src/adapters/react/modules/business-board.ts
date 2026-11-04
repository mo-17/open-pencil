import {
  BUSINESS_BOARD_CONFIG_SOURCE,
  BUSINESS_BOARD_STYLE_SOURCE
} from '#compiler/adapters/business-board/source'

import {
  BUSINESS_BOARD_PLUGIN_ID,
  BUSINESS_BOARD_MODULE_TYPE,
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
} from '@open-pencil/core/plugins'

import { REACT_MODULE_POSITIONED_HOST_SOURCE } from './runtime-source'
import type { ReactModuleAdapter } from './types'

export function buildOpenPencilBusinessBoardComponent(): string {
  return `import {useState,useEffect,type CSSProperties,type HTMLAttributes} from 'react'
${BUSINESS_BOARD_CONFIG_SOURCE}
interface Props extends HTMLAttributes<HTMLDivElement> {config:BoardConfig}
export default function OpenPencilBusinessBoard({config,lang,className,style,children,...hostProps}:Props) {
 const [rows,setRows]=useState(()=>cloneBoardRows(config.records))
 const [view,setView]=useState(config.view)
 const [error,setError]=useState('')
 const revision=JSON.stringify(config)
 useEffect(()=>{setRows(cloneBoardRows(config.records));setView(config.view);setError('')},[revision])
 const copy=boardCopy(lang)
 const money=(value:number)=>boardMoney(value,config.currency,lang)
 function update(id:string,key:'title'|'owner'|'quantity'|'unitPriceCents'|'status',value:string) {
   const numeric=key==='quantity'||key==='unitPriceCents'
   const next=numeric?boardNumber(value,key==='quantity'?10000:100000000):value
   if(next===undefined||(key==='title'&&(!value.trim()||value.length>120))||(key==='owner'&&value.length>80)) {
     setError(lang?.startsWith('zh')?'请输入有效值：标题不能为空，数量为 0–10000 整数，单价为 0–100000000 分。':'Enter a valid value: title is required, quantity is an integer 0–10000, unit price is an integer 0–100000000 cents.');return
   }
   setError('');setRows(current=>current.map(row=>row.id===id?{...row,[key]:next}:row))
 }
 function add() {if(rows.length>=64)return;setRows(current=>[...current,{id:crypto.randomUUID(),title:copy.newItem,owner:'',status:'todo',start:config.days[0]??'',end:config.days[0]??'',quantity:1,unitPriceCents:0}])}
${REACT_MODULE_POSITIONED_HOST_SOURCE}
 return <div {...hostProps} data-business-board="" className={className} lang={lang} style={{...hostStyle,'--board-accent':config.accentColor} as CSSProperties}>
  <style>{${JSON.stringify(BUSINESS_BOARD_STYLE_SOURCE)}}</style>
  <div data-board-content="">
  <h2>{config.label}</h2>
  <div data-board-toolbar="" role="group" aria-label={config.label}>{boardViews.map((item,i)=><button type="button" key={item} aria-pressed={view===item} onClick={()=>setView(item)}>{copy.views[i]}</button>)}</div>
  <p data-board-hint="">{copy.local}</p>
  {error&&<p role="alert">{error}</p>}
  <div data-board-scroll="">
  {view==='table'&&<><table aria-label={config.label}><thead><tr>{[copy.item,copy.owner,copy.quantity,copy.price,copy.amount,copy.statuses.join(' / '),copy.remove].map((label,i)=><th key={i} scope="col">{label}</th>)}</tr></thead><tbody>
   {rows.map(row=><tr key={row.id} data-board-row={row.id}>
    <td>{config.editable?<input aria-label={copy.item+' '+row.id} value={row.title} maxLength={120} onChange={e=>update(row.id,'title',e.target.value)}/>:row.title}</td>
    <td>{config.editable?<input aria-label={copy.owner+' '+row.id} value={row.owner} maxLength={80} onChange={e=>update(row.id,'owner',e.target.value)}/>:row.owner}</td>
    <td>{config.editable?<input aria-label={copy.quantity+' '+row.id} type="number" min={0} max={10000} step={1} value={row.quantity} onChange={e=>update(row.id,'quantity',e.target.value)}/>:row.quantity}</td>
    <td>{config.editable?<input aria-label={copy.price+' '+row.id} type="number" min={0} max={100000000} step={1} value={row.unitPriceCents} onChange={e=>update(row.id,'unitPriceCents',e.target.value)}/>:money(row.unitPriceCents)}</td>
    <td>{money(row.quantity*row.unitPriceCents)}</td>
    <td><select aria-label={row.title+' status'} disabled={!config.editable} value={row.status} onChange={e=>update(row.id,'status',e.target.value)}>{boardStatuses.map((status,i)=><option value={status} key={status}>{copy.statuses[i]}</option>)}</select></td>
    <td>{config.editable&&<button type="button" aria-label={copy.remove+' '+row.title} onClick={()=>setRows(current=>current.filter(item=>item.id!==row.id))}>{copy.remove}</button>}</td>
   </tr>)}
  </tbody></table><output data-board-total="" aria-live="polite">{copy.total}: {money(boardTotal(rows))}</output></>}
  {view==='kanban'&&<div data-board-kanban="">{boardStatuses.map((status,i)=><section key={status} data-board-column="" aria-label={copy.statuses[i]}><h3>{copy.statuses[i]} · {rows.filter(row=>row.status===status).length}</h3>
   {rows.filter(row=>row.status===status).map(row=><article key={row.id}><strong>{row.title}</strong><p>{row.owner}</p><p>{row.start} → {row.end}</p><select aria-label={row.title+' status'} disabled={!config.editable} value={row.status} onChange={e=>update(row.id,'status',e.target.value)}>{boardStatuses.map((s,j)=><option key={s} value={s}>{copy.statuses[j]}</option>)}</select></article>)}
  </section>)}</div>}
  {view==='calendar'&&<><p>{copy.schedule}: {config.days[0]} → {config.days.at(-1)}</p><div data-board-calendar="">{config.days.map(day=><section key={day} data-board-day="" aria-label={day}><time dateTime={day}>{day}</time>{rows.filter(row=>row.start<=day&&row.end>=day).map(row=><span key={row.id} data-board-event="">{row.title}</span>)}</section>)}</div></>}
  {view==='gantt'&&<div data-board-gantt=""><div data-board-gantt-row=""><strong>{copy.item}</strong><div data-board-track="">{config.days.map(day=><time key={day} data-board-date="" dateTime={day}>{day.substring(5)}</time>)}</div></div>{rows.map(row=><div key={row.id} data-board-gantt-row=""><span>{row.title}<small> · {row.start} → {row.end}</small></span><div data-board-track="">{boardBar(row,config.days)?<span role="img" aria-label={row.title+' '+row.start+' '+row.end} data-board-bar="" style={boardBar(row,config.days)}/>:<small style={{gridColumn:'1 / -1'}}>{copy.outside}</small>}</div></div>)}</div>}
  </div>
  {!rows.length&&<p role="status">{copy.empty}</p>}
  {config.editable&&<div data-board-toolbar=""><button type="button" disabled={rows.length>=64} onClick={add}>{copy.add}</button><button type="button" onClick={()=>{setRows(cloneBoardRows(config.records));setError('')}}>{copy.reset}</button><span data-board-hint="">{rows.length}/64 · {copy.limit}</span></div>}
  </div>
  {children}
 </div>
}
`
}
export const BUSINESS_BOARD_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  pluginId: BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  componentName: 'OpenPencilBusinessBoard',
  runtimePath: 'src/__openpencil_business_board.tsx',
  rootImportPath: './__openpencil_business_board',
  nestedImportPath: '../__openpencil_business_board',
  buildRuntime: buildOpenPencilBusinessBoardComponent
})
export const MARKETPLACE_BUSINESS_BOARD_REACT_MODULE_ADAPTER: ReactModuleAdapter = Object.freeze({
  ...BUSINESS_BOARD_REACT_MODULE_ADAPTER,
  pluginId: MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  componentName: 'OpenPencilMarketplaceBusinessBoard',
  runtimePath: 'src/__openpencil_marketplace_business_board.tsx',
  rootImportPath: './__openpencil_marketplace_business_board',
  nestedImportPath: '../__openpencil_marketplace_business_board'
})
