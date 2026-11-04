import { VIDEO_URL_SOURCE } from '#compiler/adapters/video/url'

export const MARKETPLACE_CATALOG_DEPENDENCIES = Object.freeze({ valibot: '1.5.0' })
export const MARKETPLACE_CATALOG_RUNTIME_SOURCE =
  `${VIDEO_URL_SOURCE}\n` +
  String.raw`
import * as v from 'valibot'
export interface MarketplaceCatalogConfig { title: string; sourceUrl: string; marketplaceUrl: string; accentColor: string; pageSize: number }
const catalogReleaseSchema = v.looseObject({channel:v.pipe(v.string(),v.maxLength(32)),version:v.pipe(v.string(),v.maxLength(80))})
const catalogPluginSchema = v.looseObject({
 pluginId:v.pipe(v.string(),v.minLength(1),v.maxLength(160)),publisherId:v.pipe(v.string(),v.maxLength(160)),
 name:v.pipe(v.string(),v.minLength(1),v.maxLength(200)),summary:v.pipe(v.string(),v.maxLength(2000)),
 categories:v.pipe(v.array(v.pipe(v.string(),v.maxLength(80))),v.maxLength(20)),
 releases:v.pipe(v.array(catalogReleaseSchema),v.maxLength(50))
})
const catalogResponseSchema = v.pipe(v.string(),v.parseJson(),v.array(catalogPluginSchema),v.maxLength(256))
type CatalogPlugin = v.InferOutput<typeof catalogPluginSchema>
const CATALOG_CSS = '[data-market-catalog]{box-sizing:border-box;height:100%;min-height:0;overflow:auto;background:#fafbf8;color:#192d2a;padding:24px;font:14px/1.6 system-ui,-apple-system,"PingFang SC",sans-serif;border-radius:12px}[data-market-catalog] *{box-sizing:border-box}[data-market-catalog] h2{font-size:25px;margin:0 0 8px}[data-market-catalog] p{margin:6px 0 14px;color:#5b6e61}[data-market-catalog] button,[data-market-catalog] input,[data-market-catalog] select{font:inherit;border:1px solid #cbd8cd;border-radius:7px;padding:9px 12px;background:#fff;color:inherit}[data-market-catalog] button{cursor:pointer}[data-market-catalog] button:focus-visible,[data-market-catalog] a:focus-visible,[data-market-catalog] input:focus-visible,[data-market-catalog] select:focus-visible{outline:3px solid var(--catalog-accent);outline-offset:3px}[data-market-catalog] button:disabled{opacity:.5;cursor:default}[data-market-catalog] [data-toolbar]{display:flex;gap:10px;flex-wrap:wrap;margin:20px 0}[data-market-catalog] input{flex:1;min-width:160px}[data-market-catalog] select{min-width:160px;max-width:100%}[data-market-catalog] [data-cards]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px}[data-market-catalog] article{border:1px solid #dce3dd;border-radius:10px;background:white;padding:20px;display:flex;flex-direction:column;min-width:0}[data-market-catalog] article h3{font-size:17px;margin:10px 0 5px;overflow-wrap:anywhere}[data-market-catalog] article p{font-size:13px;flex:1;overflow-wrap:anywhere}[data-market-catalog] small{color:#5b6e61;overflow-wrap:anywhere}[data-market-catalog] [data-badge]{align-self:start;font-size:11px;background:#e7efe5;color:var(--catalog-accent);border-radius:4px;padding:4px 7px}[data-market-catalog] article button{color:var(--catalog-accent);margin-top:12px;text-align:left;background:#f4f7f1}[data-market-catalog] [data-pagination]{display:flex;align-items:center;justify-content:center;gap:14px;margin-top:22px}[data-market-catalog] dialog{width:min(580px,calc(100vw - 32px));max-height:80vh;overflow:auto;border:1px solid #cbd8cd;border-radius:12px;padding:28px;color:#192d2a;font:14px/1.8 system-ui}[data-market-catalog] dialog::backdrop{background:#14291e70}[data-market-catalog] dialog a{display:inline-block;padding:10px 14px;border-radius:6px;background:var(--catalog-accent);color:white;text-decoration:none;margin-right:12px}[data-market-catalog] dialog h3{margin:5px 0 15px;font-size:23px;overflow-wrap:anywhere}[data-market-catalog] [role=alert]{color:#8b3f18;background:#fff0df;padding:12px;border-radius:6px}'
function catalogElement<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el}
async function boundedCatalogText(response:Response):Promise<string>{
 const reader=response.body?.getReader();if(!reader)throw new Error('目录响应没有可读取内容。')
 const decoder=new TextDecoder();let length=0;let text=''
 try{for(;;){const part=await reader.read();if(part.done)break;length+=part.value.byteLength;if(length>524288)throw new Error('目录超过 512 KB 上限。');text+=decoder.decode(part.value,{stream:true})}return text+decoder.decode()}
 finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
}
export function mountMarketplaceCatalog(host:HTMLDivElement,config:MarketplaceCatalogConfig,preview=false):()=>void{
 const root=catalogElement('section');root.dataset.marketCatalog='';root.style.setProperty('--catalog-accent',config.accentColor)
 const surface=host.shadowRoot??host.attachShadow({mode:'open'});const stylesheet=new CSSStyleSheet();stylesheet.replaceSync(CATALOG_CSS);surface.adoptedStyleSheets=[stylesheet];const heading=catalogElement('h2',config.title)
 const hint=catalogElement('p','公开目录展示 · 安装与签名校验在 OpenPencil 编辑器中完成。')
 const toolbar=catalogElement('div');toolbar.dataset.toolbar=''
 const search=catalogElement('input');search.type='search';search.placeholder='搜索名称、简介或发布者';search.setAttribute('aria-label','搜索插件');search.maxLength=200
 const category=catalogElement('select');category.setAttribute('aria-label','插件分类')
 const load=catalogElement('button',preview?'加载公开目录':'刷新目录');load.type='button'
 const status=catalogElement('p',preview?'预览默认不发起请求，点击加载公开目录。':'正在读取公开目录…');status.setAttribute('role','status');status.setAttribute('aria-live','polite')
 const cards=catalogElement('div');cards.dataset.cards=''
 const pagination=catalogElement('div');pagination.dataset.pagination=''
 const previous=catalogElement('button','上一页');previous.type='button';const next=catalogElement('button','下一页');next.type='button';const count=catalogElement('span')
 const dialog=catalogElement('dialog');const dialogTitle=catalogElement('h3');dialogTitle.id='catalog-detail-'+crypto.randomUUID();dialog.setAttribute('aria-labelledby',dialogTitle.id)
 const dialogBody=catalogElement('p');const identity=catalogElement('p');const version=catalogElement('p');const boundary=catalogElement('p','这里不会直接安装或执行插件。请在编辑器确认发布者、权限与签名后安装。')
 const more=catalogElement('a','在插件市场查看');const close=catalogElement('button','关闭详情');close.type='button'
 dialog.append(dialogTitle,dialogBody,identity,version,boundary,more,close)
 toolbar.append(search,category,load);pagination.append(previous,count,next);root.append(heading,hint,toolbar,status,cards,pagination,dialog);surface.replaceChildren(root)
 let plugins:CatalogPlugin[]=[];let page=0;let disposed=false;let controller:AbortController|undefined;let returnFocus:HTMLButtonElement|undefined
 const market=safeVideoURL(config.marketplaceUrl);const source=safeVideoURL(config.sourceUrl)
 const detail=(plugin:CatalogPlugin,button:HTMLButtonElement)=>{if(!market)return;returnFocus=button;dialogTitle.textContent=plugin.name;dialogBody.textContent=plugin.summary;identity.textContent=plugin.pluginId+' · '+plugin.publisherId;version.textContent='版本：'+plugin.releases.map(release=>release.channel+' '+release.version).join(' / ');const url=new URL(market);url.searchParams.set('plugin',plugin.pluginId);more.href=url.href;dialog.showModal();close.focus()}
 const render=()=>{
  const query=search.value.normalize('NFC').trim().toLowerCase();const selected=category.value
  const filtered=plugins.filter(plugin=>(!selected||plugin.categories.includes(selected))&&(!query||[plugin.name,plugin.summary,plugin.pluginId,plugin.publisherId].some(value=>value.normalize('NFC').toLowerCase().includes(query))))
  const pages=Math.max(1,Math.ceil(filtered.length/config.pageSize));page=Math.min(page,pages-1);cards.replaceChildren()
  filtered.slice(page*config.pageSize,(page+1)*config.pageSize).forEach(plugin=>{const card=catalogElement('article');const badge=catalogElement('span',plugin.categories.join(' · ')||'工具');badge.dataset.badge='';const title=catalogElement('h3',plugin.name);const summary=catalogElement('p',plugin.summary);const publisher=catalogElement('small',plugin.publisherId);const button=catalogElement('button','查看 '+plugin.name);button.type='button';button.addEventListener('click',()=>detail(plugin,button));card.append(badge,title,summary,publisher,button);cards.append(card)})
  status.setAttribute('role','status');status.textContent=plugins.length?(filtered.length?'显示 '+filtered.length+' 个插件 · 公开目录':'没有符合条件的插件，请清空搜索或更换分类。'):'目录暂无插件。'
  count.textContent=(page+1)+' / '+pages;previous.disabled=page===0;next.disabled=page>=pages-1;pagination.hidden=filtered.length<=config.pageSize
 }
 const refresh=async()=>{
  if(!source||!market){status.textContent='请配置有效的公开 HTTPS 目录与详情页地址。';status.setAttribute('role','alert');return}
  controller?.abort();const request=new AbortController();controller=request;const timeout=setTimeout(()=>request.abort(),15000);load.disabled=true;status.textContent='正在读取公开目录…';status.setAttribute('role','status')
  try{const response=await fetch(source,{credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:request.signal});if(!response.ok)throw new Error('目录读取失败（HTTP '+response.status+'）。');const text=await boundedCatalogText(response);const parsed=v.safeParse(catalogResponseSchema,text);if(!parsed.success)throw new Error('目录格式不受支持或超过展示上限。');if(disposed||controller!==request)return;plugins=parsed.output;const selected=category.value;category.replaceChildren(catalogElement('option','全部分类'));const first=category.options.item(0);if(first)first.value='';Array.from(new Set(plugins.flatMap(plugin=>plugin.categories))).sort().forEach(value=>{const option=catalogElement('option',value);option.value=value;category.append(option)});category.value=Array.from(category.options).some(option=>option.value===selected)?selected:'';page=0;render()}
  catch(error){if(disposed||controller!==request)return;plugins=[];status.setAttribute('role','alert');status.textContent=error instanceof Error&&error.name!=='AbortError'?error.message:'目录读取超时，请重试。';cards.replaceChildren();pagination.hidden=true}
  finally{clearTimeout(timeout);if(!disposed&&controller===request)load.disabled=false}
 }
 search.addEventListener('input',()=>{page=0;render()});category.addEventListener('change',()=>{page=0;render()});previous.addEventListener('click',()=>{page=Math.max(0,page-1);render()});next.addEventListener('click',()=>{page++;render()});load.addEventListener('click',()=>{void refresh()});close.addEventListener('click',()=>dialog.close());dialog.addEventListener('close',()=>returnFocus?.focus());pagination.hidden=true
 if(!preview)void refresh()
 return()=>{disposed=true;controller?.abort();if(dialog.open)dialog.close();surface.replaceChildren();surface.adoptedStyleSheets=[]}
}
`
