/** 阶段三：解析与复核侧栏面板——真实主窗口入口。
 * 原文先可看；后台解析有进度/取消/失败；解析版本、待复核、旧新对照与显式修复全部可见可操作。 */
import{useEffect,useId,useState}from'react';import{useSyncExternalStore}from'react';
import type{PaperAsset}from'../../shared/workspace-api';
import type{EvidenceRecord}from'../../shared/evidence-api';
import type{ParseRevisionRecord,PendingReviewRecord,AnchorRepairRecord}from'../../shared/parse-api';
import{ParsePanelSession}from'./ParsePanelSession';
import'./parse-panel.css';
const STATUS_LABEL:Record<string,string>={parsed:'已解析',failed:'失败（旧解析保持可读）',cancelled:'已取消（不含结果）'};
const IMPACT_LABEL:Record<string,string>={changed:'来源已变化',unchanged:'未变化',undetermined:'无法判定页级影响'};
const REVIEW_STATUS_LABEL:Record<string,string>={pending:'待复核',resolved_unchanged:'已确认未受影响',resolved_reviewed:'已人工复核',dismissed:'已忽略'};
const REPAIR_STATUS_LABEL:Record<string,string>={proposed:'待处理',confirmed:'已确认（旧锚点保留）',rejected:'已拒绝（旧引用不变）'};
export function ParsePanel({paper,session,evidence,onOpenPage}:{paper:PaperAsset|null;session:ParsePanelSession;evidence:readonly EvidenceRecord[];onOpenPage?:(anchor:unknown)=>void}){
 const snapshot=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const id=paper?.paperVersionId??'',prefix=useId(),[offlineOpen,setOfflineOpen]=useState(false);
 useEffect(()=>{setOfflineOpen(false);if(paper){session.bindPaper(paper);void session.refresh(id);}},[id,paper?.sha256,session]);
 if(!paper)return null;
 if(snapshot.paperVersionId!==id)return<details data-testid={'parse-panel-'+id}><summary>解析与复核 · 读取中</summary></details>;
 const inputDisabled=snapshot.status!=='ready'||snapshot.recoveryAvailable||snapshot.recoveryStatus==='read_only'||snapshot.recoveryStatus==='conflict';
 const disabled=snapshot.running||snapshot.unconfirmed||inputDisabled;
 return<details className="wb-parsepanel" data-testid={'parse-panel-'+id}>
  <summary><span>解析与复核</span><small>{snapshot.running?'解析中…':`${snapshot.parses.length} 个解析版本 · ${snapshot.reviews.length} 待复核 · ${snapshot.repairs.length} 项修复`}</small></summary>
  <div className="wb-parsepanel-body">
   <p className="wb-parsepanel-hint">原件逐字节不变；每次解析生成新的不可变版本；重新解析后只有真实引用了"已变化页"的成果进入待复核。未做 OCR 不声称识别。</p>
   {snapshot.recoveryMessage&&<p className="wb-parsepanel-status" role="status" data-testid="parse-recovery-status">{snapshot.recoveryMessage}</p>}
   {snapshot.recoveryAvailable&&<div className="wb-parsepanel-actions"><small>恢复对象：{paper.fileName} · 原件 {paper.sha256.slice(0,12)}</small><button aria-label="恢复本篇解析输入" disabled={snapshot.running||['loading','read_only','conflict'].includes(snapshot.recoveryStatus)} onClick={()=>void session.restoreRecovery(id)}>{snapshot.recoveryStatus==='loading'?'正在读取恢复稿…':'恢复本篇解析输入'}</button><button disabled={snapshot.running||['read_only','conflict'].includes(snapshot.recoveryStatus)} onClick={()=>{if(window.confirm('确认放弃本篇已写盘的解析恢复稿？正式成果与原件不会被删除。'))void session.discardRecovery(id,true);}}>放弃本篇恢复稿</button></div>}
   {(snapshot.recoveryStatus==='error'||snapshot.recoveryStatus==='saving')&&!snapshot.unconfirmed&&!snapshot.recoveryAvailable&&<button disabled={snapshot.running} onClick={()=>void session.flushRecovery(id)}>重试解析输入写盘</button>}
   {(snapshot.offlineJson.length>0||snapshot.actionNote.length>0)&&<button onClick={()=>void session.exportInput(id)}>导出解析输入副本</button>}
   <div className="wb-parsepanel-actions">
    <button data-testid="parse-run-local" disabled={disabled} onClick={()=>void session.runLocalParse(id)}>用本机解析器解析（PDF 文字层）</button>
    <button disabled={!snapshot.running} onClick={()=>void session.cancelCurrent()}>取消</button>
    <button disabled={snapshot.running} onClick={()=>setOfflineOpen(v=>!v)} aria-expanded={offlineOpen}>导入离线解析结果…</button>
   </div>
   {offlineOpen&&<div className="wb-parsepanel-offline"><label htmlFor={prefix+'offline'}>离线结果 JSON（必须含 parser.id/version/source_note）<textarea id={prefix+'offline'} aria-label="离线解析结果 JSON" rows={4} disabled={inputDisabled} value={snapshot.offlineJson} onChange={e=>session.edit(id,{offlineJson:e.target.value})} placeholder='{"parser":{"id":"…","version":"…","source_note":"外部工具与来源"},"page_count":1,"page_texts":["…"]}'/></label><button disabled={disabled||!snapshot.offlineJson.trim()} onClick={()=>void session.runOfflineImport(id,snapshot.offlineJson)}>导入（记录来源，不冒称本机运行）</button></div>}
   <label className="wb-parsepanel-offline">复核 / 修复说明（模糊候选须填写）<textarea aria-label="复核修复说明" maxLength={2000} disabled={inputDisabled} value={snapshot.actionNote} onChange={e=>session.edit(id,{actionNote:e.target.value})}/></label>
   <div className="wb-parsepanel-actions">{snapshot.unconfirmed&&<button data-testid="parse-retry" disabled={snapshot.running} onClick={()=>void session.retry(id)}>重试原请求</button>}<button disabled={snapshot.running||snapshot.unconfirmed||inputDisabled} onClick={()=>{if(window.confirm('确认放弃本篇未提交输入并清理对应恢复稿？正式成果与原件保持。'))void session.discardRecovery(id,true);}}>放弃未提交输入</button><button disabled={snapshot.running} onClick={()=>void session.refresh(id)}>刷新解析列表</button></div>
   {snapshot.notice&&<p className="wb-parsepanel-status" role="status">{snapshot.notice}</p>}
   {snapshot.status!=='ready'&&snapshot.status!=='loading'&&<p className="wb-parsepanel-error" role="alert">{snapshot.message||'当前不可用。'}</p>}
   <section className="wb-parsepanel-section" aria-label="解析版本">
    <h4>解析版本（{snapshot.parses.length}）</h4>
    {!snapshot.parses.length?<p className="wb-parsepanel-empty">尚未解析。首次解析是基线，不产生待复核。</p>:snapshot.parses.map((p:ParseRevisionRecord)=><article key={p.id} data-parse-id={p.id} className="wb-parsepanel-row"><b>{STATUS_LABEL[p.parseStatus]??p.parseStatus}</b> · {p.adapterId}@{p.adapterVersion}{p.adapterKind==='offline_import'?`（离线导入：${p.adapterSourceNote??'来源未注明'}）`:''}<br/><small>{new Date(p.createdAt).toLocaleString()} · 覆盖 {p.coveredPages.length}/{p.pageCount} 页 · 段块 {p.blocks.length}{p.parentParseId?' · 基于上一版本':''}</small><br/><small>{p.textAvailability==='saved_snapshot'?'正文已随版本保存，可重开后使用':p.textAvailability==='legacy_reparse'?'旧版本：匹配时重取本机文字并核对摘要':p.parseStatus==='parsed'?'旧离线版本未保留正文，需重新导入完整结果':'本次不含可用正文'}</small>{p.failureReason&&<p className="wb-parsepanel-error">{p.failureReason}</p>}</article>)}
   </section>
   <section className="wb-parsepanel-section" aria-label="待复核">
    <h4>待复核（{snapshot.reviews.length}）</h4>
    {!snapshot.reviews.length?<p className="wb-parsepanel-empty">没有待复核：来源未变或引用页未变时不打扰。</p>:snapshot.reviews.map((r:PendingReviewRecord)=><article key={r.id} data-review-id={r.id} className="wb-parsepanel-row"><b>{IMPACT_LABEL[r.impact]}</b> · {r.artifactType}{r.changedPages.length?` · 变化页 ${r.changedPages.map(p=>p+1).join('、')}`:''}<br/><small>{r.reason}</small><div className="wb-parsepanel-actions"><button aria-label={'复核 '+r.id} disabled={disabled} onClick={()=>void session.resolveReview(id,r,'resolved_reviewed')}>已人工复核</button><button aria-label={'确认未受影响 '+r.id} disabled={disabled} onClick={()=>void session.resolveReview(id,r,'resolved_unchanged')}>未受影响</button><button aria-label={'忽略 '+r.id} disabled={disabled} onClick={()=>void session.resolveReview(id,r,'dismissed')}>忽略</button></div></article>)}
   </section>
   <section className="wb-parsepanel-section" aria-label="锚点修复">
    <h4>锚点修复（{snapshot.repairs.length}）</h4>
    {!snapshot.repairs.length?<p className="wb-parsepanel-empty">暂无修复记录。可在摘录失配时生成候选。</p>:snapshot.repairs.map((rep:AnchorRepairRecord)=><article key={rep.id} data-repair-id={rep.id} className="wb-parsepanel-row"><b>{REPAIR_STATUS_LABEL[rep.repairStatus]}</b><br/><small>旧锚点：第 {(rep.oldAnchor as{page_index:number}).page_index+1} 页 · “{String((rep.oldAnchor as{quote:string}).quote).slice(0,40)}”</small>{rep.newAnchor!=null&&<><br/><small>新锚点：第 {(rep.newAnchor as{page_index:number}).page_index+1} 页（已确认，页级）</small>{onOpenPage&&<button aria-label={'查看修复新页 '+rep.id} onClick={()=>onOpenPage(rep.newAnchor)}>查看新页（无精确矩形）</button>}</>}{rep.repairStatus==='proposed'&&rep.candidates.map((c,i)=><p key={i} className={'wb-parsepanel-candidate'+(c.match_kind==='exact'?' is-exact':' is-fuzzy')}><b>{c.match_kind==='exact'?'精确（同页完整匹配）':'模糊（仅候选，非精准回跳）'}</b> · 第 {c.page_index+1} 页<br/><small>{c.note}</small><button aria-label={'确认候选 '+(i+1)} disabled={disabled} onClick={()=>void session.confirmRepair(id,rep,i,c.match_kind==='fuzzy')}>确认</button></p>)}{rep.repairStatus==='proposed'&&<button aria-label={'拒绝候选 '+rep.id} disabled={disabled} onClick={()=>void session.rejectRepair(id,rep)}>拒绝（旧引用不变）</button>}</article>)}
    {evidence.length>0&&<details className="wb-parsepanel-offline"><summary>为某条摘录生成修复候选</summary>{evidence.filter(ev=>ev.anchor.paper_version_id===id).map(ev=><p key={ev.id}><button aria-label={'生成候选 '+ev.id} disabled={disabled} onClick={()=>void session.proposeRepair(ev.id,undefined,id)}>第 {ev.anchor.page_index+1} 页 · “{ev.anchor.quote.slice(0,30)}” 生成候选</button></p>)}</details>}
   </section>
  </div>
 </details>;
}
