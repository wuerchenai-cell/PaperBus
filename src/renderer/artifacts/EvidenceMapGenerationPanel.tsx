import {useSyncExternalStore} from 'react';
import type {PaperAsset} from '../../shared/workspace-api';
import type {MapResult} from '../../shared/map-artifact-api';
import type {EvidenceMapGenerationSession} from './EvidenceMapGenerationSession';

export function EvidenceMapGenerationPanel({paper,session,onPrepare,onGenerated}:{paper:PaperAsset|null;session:EvidenceMapGenerationSession;onPrepare:()=>Promise<boolean>;onGenerated:(result:Extract<MapResult,{map:unknown}>)=>Promise<void>}){
 useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 if(!paper)return null;
 const source={paperVersionId:paper.paperVersionId,assetSha256:paper.sha256},entry=session.entry(source),p=entry.preview;
 const locked=session.busy||session.leaving||!session.prepareLeave(),selectionLocked=locked||Boolean(entry.request)||p?.status!=='ready';
 function toggle(id:string){session.select(source,entry.selected.includes(id)?entry.selected.filter(x=>x!==id):[...entry.selected,id]);}
 return <details className="paper-artifact-shelf evidence-map-generator" data-testid={'evidence-map-generation-'+paper.paperVersionId}>
  <summary>从摘录生成证据图</summary>
  <p className="paper-artifact-source">{paper.fileName}</p>
  <p>把已核对来源的摘录排列成独立卡片。保留原文回跳，不复制正文，不自动判断支持或矛盾关系。</p>
  <div className="html-shelf-import"><button disabled={locked} onClick={()=>void session.preview(source)}>{entry.request?'读取新预览，准备另一张图':'读取本篇摘录'}</button></div>
  {p&&<><p>预览修订 {p.revision} · 可用 {p.items.length} 条 · 已选 {entry.selected.length}/200</p>
   {p.unavailable.length>0&&<p role="alert">{p.unavailable.length} 条来源暂不可核对，已排除并保留。</p>}
   {!p.items.length&&<p>本篇暂无可用摘录。先在原件中选中文字并保存摘录。</p>}
   <div className="evidence-map-selection" aria-label="生成图的摘录选择">{p.items.map(e=><label key={e.id} className="evidence-map-option"><input type="checkbox" aria-label={'选择摘录 '+e.id} checked={entry.selected.includes(e.id)} disabled={selectionLocked||entry.selected.length>=200&&!entry.selected.includes(e.id)} onChange={()=>toggle(e.id)}/><span><strong>第 {e.anchor.page_index+1} 页 · {e.verification==='source_checked'?'已核对来源':'待核验'}</strong><span>{e.anchor.quote||'来源区域摘录'}</span></span></label>)}</div>
   <div className="html-shelf-import"><button disabled={selectionLocked} onClick={()=>session.select(source,p.items.slice(0,200).map(e=>e.id))}>选择前 {Math.min(200,p.items.length)} 条</button><button disabled={selectionLocked} onClick={()=>session.select(source,[])}>清空选择</button></div>
  </>}
  <button className="evidence-map-generate" disabled={session.busy||session.leaving||entry.needsReview||!entry.request&&(!entry.selected.length||p?.status!=='ready')} onClick={()=>void session.generate(source,onPrepare,onGenerated)}>{entry.unconfirmed?'重试确认原证据图请求':entry.result?'确认原证据图回执':'生成所选摘录的独立证据图'}</button>
  {entry.notice&&<p role="status">{entry.notice}</p>}
  <small>生成后可移动卡片、手动连线。新预览会清空选择；再次生成会创建另一张图，已有图保持。</small>
 </details>;
}
