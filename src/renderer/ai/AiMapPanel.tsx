import {useSyncExternalStore} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import {AiMapSession,type AiMapSaved} from './AiMapSession';
import './ai-map-panel.css';
const kinds={related:'相关',supports:'支持',contradicts:'矛盾'};
export function AiMapPanel({paper,session,onPrepare,onAdopted}:{paper:PaperAsset|null;session:AiMapSession;onPrepare:()=>Promise<boolean>;onAdopted:(saved:AiMapSaved)=>Promise<void>}){
 useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);if(!paper)return null;
 const source={paperVersionId:paper.paperVersionId,assetSha256:paper.sha256},entry=session.entry(source),locked=session.busy||session.leaving||!session.prepareLeave(),fixed=Boolean(entry.request),candidate=entry.candidate;
 return <details className="pb-ai-map" data-testid={'ai-map-panel-'+paper.paperVersionId} onToggle={event=>{if(event.currentTarget.open&&!entry.loaded&&!locked)void session.loadEvidence(source);}}>
  <summary>外部 Agent 证据图</summary><div className="pb-ai-map-body"><p className="pb-ai-map-source">{paper.fileName}</p><p className="pb-ai-map-caption">选摘录 → 导出任务 → 外部处理 → 核对并保存</p>
   <div className="pb-ai-map-step"><span>01</span><strong>选本次需要的证据</strong><small>{entry.evidenceIds.length} / 200</small></div>
   {!entry.loaded&&<button disabled={locked} onClick={()=>void session.loadEvidence(source)}>读取可用摘录</button>}
   <div className="pb-ai-map-evidence">{entry.items.map(e=><label key={e.id}><input type="checkbox" aria-label={'选中摘录 '+e.id} checked={entry.evidenceIds.includes(e.id)} disabled={locked||fixed||!entry.writable||entry.evidenceIds.length>=200&&!entry.evidenceIds.includes(e.id)} onChange={event=>session.update(source,{evidenceIds:event.target.checked?[...entry.evidenceIds,e.id]:entry.evidenceIds.filter(id=>id!==e.id)})}/><span><small>第 {e.anchor.page_index+1} 页</small><span>{e.anchor.quote||'区域摘录'}</span></span></label>)}</div>
   {entry.loaded&&!entry.items.length&&<p className="pb-ai-map-caption">先在原文中保存摘录，再回到这里刷新。</p>}
   <button className="pb-ai-map-quiet" disabled={locked||fixed} onClick={()=>void session.loadEvidence(source)}>刷新可用摘录</button>
   {entry.unavailable.length>0&&<p className="pb-ai-map-caption">有 {entry.unavailable.length} 条摘录暂不可用，原记录保留。</p>}
   <label className="pb-ai-map-instruction">本次任务指令<textarea aria-label="AI 证据图指令" rows={3} maxLength={8000} placeholder="例如：比较这些方法如何支持结论，并写明关系的依据。" disabled={locked||fixed} value={entry.instruction} onChange={event=>session.update(source,{instruction:event.target.value})}/></label>
   <p className="pb-ai-map-scope">导出范围：整份阅读 PDF 及所选摘录。请手动交给你选择的外部 Agent；不会自动发送或调用模型。</p>
   <button className="pb-ai-map-primary" disabled={session.busy||session.leaving||entry.unconfirmed==='adopt'||locked&&entry.unconfirmed!=='export'||!entry.request&&(!entry.loaded||!entry.writable||!entry.evidenceIds.length||!entry.instruction.trim())} onClick={()=>void session.export(source,onPrepare)}>{entry.unconfirmed==='export'?'重试原任务导出':'导出 AI 证据图任务'}</button>
   {entry.directory&&<p className="pb-ai-map-path" aria-label="AI 证据图导出目录">{entry.directory}</p>}
   <div className="pb-ai-map-step"><span>02</span><strong>核对外部结果</strong></div><button disabled={locked} onClick={()=>void session.preview(source,onPrepare)}>选择 AI 图结果预览</button>
   {candidate&&<section className="pb-ai-map-preview" aria-label="AI 证据图候选预览"><strong className="pb-ai-map-badge">AI 候选 · 未核验</strong><h4>{candidate.title}</h4><p className="pb-ai-map-caption">{candidate.graph.nodes.length} 个概念 · {candidate.graph.edges.length} 条待核验关系</p><ol>{candidate.graph.nodes.map(n=>{const ref=candidate.provenance.evidence.find(e=>e.id===n.evidence_id),item=entry.items.find(e=>e.id===n.evidence_id&&e.revision===ref?.revision);return <li key={n.id}><strong>{n.label}</strong><small>第 {(ref?.page_index??0)+1} 页 · {n.evidence_id}</small><p>{item?.anchor.quote||'按已登记摘录定位来源；请在保存后的图中查看原文。'}</p></li>;})}</ol><ul>{candidate.graph.edges.map(e=><li key={e.id}><strong>{candidate.graph.nodes.find(n=>n.id===e.source)?.label} → {candidate.graph.nodes.find(n=>n.id===e.target)?.label}</strong><small>AI {kinds[e.kind]} · 未核验</small><p>{e.reason}</p></li>)}</ul><button className="pb-ai-map-primary" disabled={session.busy||session.leaving||entry.unconfirmed==='export'||entry.needsPreview||Boolean(entry.adopted&&!entry.unconfirmed)} onClick={()=>void session.adopt(source,onAdopted,onPrepare)}>{entry.unconfirmed==='adopt'?'重试确认原候选':'保存为独立AI图'}</button>{entry.needsPreview&&<p>资料已变化，请明确重新选择结果预览。</p>}</section>}
   {entry.notice&&<p role="status" className="pb-ai-map-notice">{entry.notice}</p>}<button className="pb-ai-map-quiet" disabled={locked} onClick={()=>session.reset(source)}>开始新的证据图任务</button><p className="pb-ai-map-caption">未采用的预览仅保留在本次运行中，请保留外部 JSON 原件。</p>
  </div>
 </details>;
}
