/**
 * NoteDraftRecovery —— 启动时发现的草稿列表（多 base 的可发现入口）。
 *
 * 为什么必须存在：同一 note/view 可能同时有多个 base 的草稿（另一视图推进过正文），
 * 绝不能自动挑最新覆盖。这里把选择权交给用户，四个出口都显式：
 *   恢复（保持原 base） / 另存为新笔记 / 删除该草稿 / 暂不处理（保留）
 *
 * 孤立草稿（对应 view 已不存在）同样列出并标注，不允许静默删除。
 */
import type { RestorableDraft } from "./NoteJournalAdapter";
import {useState} from 'react';
import {hasHistoryRestoreIntent,historyRestoreDescription} from './history-restore-draft';
import {NativeReading} from '../reading/NativeReading';
import {draftRecycleState} from './draft-recycle';

function HistoryIntentPreview({item}:{item:RestorableDraft}){
  const[open,setOpen]=useState(false),description=historyRestoreDescription(item.draft);
  return <div className="wb-history-intent-preview">
    <p>{description.supported?'待确认历史恢复 · 目标修订 '+description.targetRevision+' · 标题：'+description.title:description.title}</p>
    <p>这份请求可能已经写入正文，但回执或清理尚未确认。确认会核对原请求，不会自动换成最新基线。</p>
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?'收起历史恢复正文':'查看历史恢复正文'}</button>
    {open&&<NativeReading body={item.draft.body} readAsset={window.paperbusWorkspace?.readAsset}/>}
  </div>;
}

function RecycledDraftPreview({item}:{item:RestorableDraft}){
  const[open,setOpen]=useState(false);
  return <div className="wb-history-intent-preview">
    {item.recycledAt&&<small>回收于 {new Date(item.recycledAt).toLocaleString('zh-CN')}</small>}
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?'收起回收稿正文':'查看回收稿正文'}</button>
    {open&&<NativeReading body={item.draft.body} readAsset={window.paperbusWorkspace?.readAsset}/>}
  </div>;
}

export interface NoteDraftRecoveryProps {
  items: readonly RestorableDraft[];
  noteTitleOf?: (noteId: string) => string | undefined;
  onRestore: (item: RestorableDraft) => void;
  onSaveAsCopy: (item: RestorableDraft) => void;
  onDiscard: (item: RestorableDraft) => void;
  onDismiss?: () => void;
}

export function NoteDraftRecovery(props: NoteDraftRecoveryProps) {
  const { items, noteTitleOf, onRestore, onSaveAsCopy, onDiscard, onDismiss } = props;
  if (!items.length) return null;

  const byView = new Map<string, RestorableDraft[]>();
  for (const item of items) {
    const key = `${item.identity.note_id}\u0000${item.identity.view_id}\u0000${draftRecycleState(item.draft)}`;
    const list = byView.get(key) ?? [];
    list.push(item);
    byView.set(key, list);
  }

  return (
    <section className="wb-draft-recovery" aria-label="待恢复草稿" data-testid="note-draft-recovery">
      <div className="wb-panel-section-title">
        待恢复草稿与回收站 <span>{items.length}</span>
      </div>
      <p className="wb-draft-recovery-hint">
        {items.some(item=>hasHistoryRestoreIntent(item.draft))?'这里包含未提交草稿或已发送、待确认的历史恢复请求。请先核对，不会自动合并、确认或覆盖。':'这些草稿尚未提交为正文。同一视图可能有多个基线，选择权在你——不会自动合并或覆盖。'}
      </p>
      <p className="wb-draft-recovery-hint">移除草稿只会放进草稿回收站，可在这里还原；还原不会自动覆盖笔记正文。</p>
      <ul className="wb-draft-recovery-list">
        {[...byView.values()].map((group) => {
          const first = group[0];
          const title = noteTitleOf?.(first.identity.note_id) ?? first.identity.note_id;
          const multipleBases = new Set(group.map(item=>item.identity.base_revision)).size > 1;
          return (
            <li key={`${first.identity.note_id}-${first.identity.view_id}-${draftRecycleState(first.draft)}`} data-testid="note-draft-group">
              <div className="wb-draft-recovery-head">
                <strong>{title}</strong>
                {draftRecycleState(first.draft)==='recycled'&&<strong>草稿回收站</strong>}
                {draftRecycleState(first.draft)==='unsupported'&&<strong>回收记录格式暂不支持，原稿保留</strong>}
                <small>
                  {first.trashId?'独立回收副本':`视图 ${first.identity.view_id}`} · {group.length} 份记录
                  {first.trashId||first.hasLiveView ? "" : " · 视图已关闭（孤立草稿）"}
                </small>
              </div>
              {multipleBases && (
                <p className="wb-draft-recovery-warn">
                  该视图存在多个基线的草稿，不能自动选最新；请逐份决定。
                </p>
              )}
              <ul className="wb-draft-recovery-bases">
                {group
                  .slice()
                  .sort((a, b) => a.identity.base_revision - b.identity.base_revision)
                  .map((item) => (
                    <li key={item.trashId??`${item.identity.view_id}-${item.identity.base_revision}`}>
                      <span className="wb-draft-recovery-base">base rev {item.identity.base_revision}</span>
                      <span className="wb-draft-recovery-gen">磁盘代次 {item.generation}</span>
                      {hasHistoryRestoreIntent(item.draft)&&draftRecycleState(item.draft)==='active'&&<HistoryIntentPreview item={item}/>}
                      {item.trashId&&<RecycledDraftPreview item={item}/>}
                      <span className="wb-draft-recovery-actions">
                        <button type="button" disabled={draftRecycleState(item.draft)==='unsupported'||draftRecycleState(item.draft)==='active'&&hasHistoryRestoreIntent(item.draft)&&!historyRestoreDescription(item.draft).supported} onClick={() => onRestore(item)} data-testid="draft-restore">
                          {draftRecycleState(item.draft)==='recycled'?'还原草稿':hasHistoryRestoreIntent(item.draft)?'确认历史恢复':'恢复'}
                        </button>
                        <button type="button" onClick={() => onSaveAsCopy(item)} data-testid="draft-save-as">
                          另存为新笔记
                        </button>
                        {draftRecycleState(item.draft)==='active'&&<button type="button" onClick={() => onDiscard(item)} data-testid="draft-discard">移入草稿回收站</button>}
                      </span>
                    </li>
                  ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {onDismiss && (
        <button type="button" className="wb-draft-recovery-later" onClick={onDismiss}>
          稍后处理（草稿继续保留）
        </button>
      )}
    </section>
  );
}
