/**
 * useNoteHost —— 把真实笔记接进画布：创建/打开、渲染、草稿落盘、关闭守门。
 *
 * 数据流（三条独立通道，互不冒充）：
 *   正文：WorkspaceService.saveNote（唯一权威）
 *   内存草稿：DraftLayer（note/view/base 分层）
 *   磁盘草稿：DraftJournalSession（CW10 API，独立 generation，只做草稿 CAS）
 *
 * 关闭：注册自己的 onBeforeClose 参与者；preload 已聚合全部保存者，
 * 任一失败都会保留窗口。只有 flush 成功才允许显示「草稿已保存」。
 */
import {submitNoteSession} from './submit-note-session';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
import {NoteCreationSession,type NoteCreationRecoveryPort} from './NoteCreationSession';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { NoteRecord } from "../../shared/workspace-api";
import type {VersionedBody} from '../../shared/domain';
import type { ToolViewInstance } from "../../shared/workspace";
import { DraftLayer } from "../../main/workspace/NoteCommitAdapter";
import { DraftJournalSession } from "./DraftJournalSession";
import { NoteJournalAdapter, type RestorableDraft } from "./NoteJournalAdapter";
import {hasHistoryRestoreIntent} from './history-restore-draft';
import {draftRecycleState} from './draft-recycle';
import { NoteSessionRegistry } from "./NoteSessionRegistry";
import { createDraftCloseGuard } from "./closeGuard";
import { saveDraftAsNewNote,draftCopyTitle } from "./noteCopyService";
import {isValidEntityId} from '../../shared/domain';
import type { NoteAuthority } from "./NoteViewSession";
import {CitationTargets} from './EvidenceReference';
import {noteOriginOf} from '../../domain/notes/candidate-origin';
import {CandidateTargets} from './CandidateTargets';
import type {ManualAnswerRecord} from '../../shared/manual-answer-api';
import type {NoteImageAsset} from '../../shared/note-image-api';


export function useNoteHost(onViewState?:(id:string,patch:{selection?:unknown;scrollTop?:number;readingFontSize?:number;readingMode?:'read'|'edit'})=>void,onOpenEvidence?:(id:string)=>void,onOpenOriginal?:(paperVersionId:string,pageIndex?:number,assetSha256?:string)=>void,onOpenRelated?:(view:ToolViewInstance)=>void,creationRecovery?:NoteCreationRecoveryPort) {
  const [citationTargets]=useState(()=>new CitationTargets());
  const [candidateTargets]=useState(()=>new CandidateTargets());
  const relatedCallback=useRef(onOpenRelated);relatedCallback.current=onOpenRelated;const openRelated=useCallback((view:ToolViewInstance)=>relatedCallback.current?.(view),[]);
  const originalCallback=useRef(onOpenOriginal);originalCallback.current=onOpenOriginal;const openOriginal=useCallback((id:string,pageIndex?:number,assetSha256?:string)=>originalCallback.current?.(id,pageIndex,assetSha256),[]);
  const sourceCallback=useRef(onOpenEvidence);sourceCallback.current=onOpenEvidence;
  const openSource=useCallback((id:string)=>sourceCallback.current?.(id),[]);
  const [journal] = useState(() => new DraftJournalSession(window.paperbusWorkspace));
  const [drafts] = useState(() => new DraftLayer());
  const [adapter] = useState(() => new NoteJournalAdapter(journal, drafts));
  const [registry] = useState(
    () =>
      new NoteSessionRegistry({
        service: { saveNote: (input: Parameters<typeof window.paperbusWorkspace.saveNote>[0]) => window.paperbusWorkspace.saveNote(input) } as never,
        drafts,
      }),
  );

  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [canonicalReadOnly,setCanonicalReadOnly]=useState(false);
  const readOnlyNow=useRef(canonicalReadOnly);readOnlyNow.current=canonicalReadOnly;
  const [creation]=useState(()=>new NoteCreationSession(window.paperbusWorkspace,{recovery:creationRecovery,canWrite:()=>!readOnlyNow.current&&!registry.isComposing&&!registry.isSubmitting&&!registry.isPreparingAttachment}));
  const creationState=useSyncExternalStore(creation.subscribe,creation.getSnapshot,creation.getSnapshot);
  useEffect(()=>{void creation.start();},[creation]);
  const [noteOrigins,setNoteOrigins]=useState<Record<string,import('../../domain/notes/note-origin').NoteOrigin>>({});
  const [draftState, setDraftState] = useState(() => adapter.state());
  const [recovery, setRecovery] = useState<RestorableDraft[]>([]);
  const [notice, setNotice] = useState("");
  const [sessionEpoch,setSessionEpoch]=useState(0);
  const startedRef = useRef(false);
  const retryInFlight=useRef(false);
  const [retryPending,setRetryPending]=useState(false);
  const copyInFlight=useRef(false);

  const retryDrafts=useCallback(async()=>{
    if(retryInFlight.current||adapter.state().pending<1)return false;
    retryInFlight.current=true;setRetryPending(true);
    try{
      // Replay the journal's original request and locked generation. It also
      // drains newer edits queued behind it; no canonical note is submitted.
      await journal.retry();await adapter.flush();setDraftState(adapter.state());setNotice('草稿已重新保存。');return true;
    }catch{
      setDraftState(adapter.state());setNotice('草稿保存仍未确认，请保留窗口并检查文件访问后重试。');return false;
    }finally{setRecovery(adapter.restorable());retryInFlight.current=false;setRetryPending(false);}
  },[journal,adapter]);

  const refreshGate = useRef({issued: 0, applied: 0, revision: 0});
  const refreshFailure=useRef<{order:number;message:string}|null>(null);
  const refreshNotes = useCallback(async (requiredNoteId?: string, strict = false) => {
    const order = ++refreshGate.current.issued;
    try {
      const snap = await withLocalReadDeadline(()=>window.paperbusWorkspace.snapshot());
      // Copy completion requires the acknowledged entity to be available to
      // renderNote. Background refreshes retain their existing notice behavior.
      if (requiredNoteId && !snap.notes?.some(note => note.id === requiredNoteId)) {
        throw Error('Copied note is not available in the current snapshot');
      }
      if (order < refreshGate.current.applied || snap.revision < refreshGate.current.revision) {
        if (requiredNoteId || strict) throw Error('Copy snapshot was superseded; retry the original request');
        return;
      }
      refreshGate.current.applied = order;
      refreshGate.current.revision = snap.revision;
      setCanonicalReadOnly(Boolean(snap.compatibility?.readOnly));
      setNotes(snap.notes ?? []);
      setNoteOrigins(snap.noteOrigins??{});
      const failure=refreshFailure.current;
      if(failure&&failure.order<=order){
        setNotice(current=>current===failure.message?'':current);
        refreshFailure.current=null;
      }
    } catch (error) {
      if(order<refreshGate.current.applied){if(requiredNoteId||strict)throw error;return;}
      const message=error instanceof LocalReadTimeout
        ?'笔记列表读取超时，已有笔记与本地稿保持；请刷新重试。'
        :'读取笔记列表失败，已有笔记与本地稿保持；请刷新重试。';
      refreshFailure.current={order,message};setNotice(message);
      if (requiredNoteId || strict) throw error;
    }
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      const state = await adapter.start();
      setDraftState(state);
      setRecovery(adapter.restorable());
      await refreshNotes();
    })();
  }, [adapter, refreshNotes]);

  /* The journal publishes actual transitions. Idle readers must not rerender
   * every 400ms; local adapter operations also publish their explicit results. */
  useEffect(() => {
    const update=()=>{const next=adapter.state();setDraftState(previous=>
      previous.persisted===next.persisted&&previous.status===next.status&&previous.pending===next.pending&&previous.message===next.message&&previous.code===next.code?previous:next);};
    const unsubscribe=journal.subscribe(update);update();return unsubscribe;
  }, [adapter,journal]);

  /* 关闭守门：flush 失败一律保留窗口 */
  useEffect(() => {
    const guard = createDraftCloseGuard(adapter);
    const stop = window.paperbusWorkspace.onBeforeClose(async () => {
      if(copyInFlight.current){setNotice('草稿副本正在确认写入，关闭已取消；请先核对另存结果。');return false;}
      if(!creation.canClose()){setNotice("新建笔记正在写入或原请求尚未确认写盘，关闭已取消；请先处理新建确认。");return false;}
      if(registry.isPreparingAttachment){setNotice("图片正在处理，关闭已取消；请完成或取消插入。");return false;}
      const ok = await guard();
      if (!ok) setNotice(`关闭已取消：${guard.lastFailure()}（草稿仍在，可重试保存）`);
      return ok;
    });
    const cancel=window.paperbusWorkspace.onCloseCancelled?.(() => setNotice("关闭已取消，草稿仍在，可继续编辑。"));
    const finalize=window.paperbusWorkspace.onFinalizeClose?.(()=>!copyInFlight.current&&!registry.isPreparingAttachment&&creation.canClose());
    return () => {stop();cancel?.();finalize?.();};
  }, [adapter]);

  const notesById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);

  const authorityOf = useCallback(
    (view: ToolViewInstance): NoteAuthority | null => {
      const id = view.resource_refs[0]?.entity_id;
      const note = id ? notesById.get(id) : undefined;
      if (!note) return null;
      return { noteId: note.id, title: note.title, revision: note.revision, body: note.body,manualAnswerAvailable:Boolean(note.manual_answer),origin:noteOrigins[note.id]??noteOriginOf(note,id=>notesById.get(id)) };
    },
    [notesById,noteOrigins],
  );

  /** Creation owns one original request until its canonical/current receipt and
   * recovery cleanup are both confirmed. Actual body storage stays saveNote. */
  const createNote=useCallback(async(title="新建笔记",paperVersionId?:string,initialBody?:VersionedBody):Promise<NoteRecord|null>=>{
    const note=await creation.create(title,paperVersionId,initialBody);
    if(note)setNotes(previous=>[...previous.filter(n=>n.id!==note.id),note]);
    setNotice(creation.getSnapshot().message);return note;
  },[creation]);
  const retryCreation=useCallback(async()=>{
    const note=await creation.retry();
    if(note)setNotes(previous=>[...previous.filter(n=>n.id!==note.id),note]);
    setNotice(creation.getSnapshot().message);return note;
  },[creation]);

  const renderNote = useCallback(
    (view: ToolViewInstance) => {
      const authority = authorityOf(view);
      if (!authority) {
        return (
          <div className="wb-tool-pending">
            <p>找不到这篇笔记的权威正文。</p>
            <p>视图引用的笔记可能已被删除；原始文件未改动。</p>
          </div>
        );
      }
      const session = registry.sessionFor(view.view_id, authority);
      const recycled=recovery.some(item=>!item.trashId&&item.identity.view_id===view.view_id&&item.identity.note_id===authority.noteId&&item.identity.base_revision===session.base&&draftRecycleState(item.draft)!=='active');
      return (
        <NoteToolBridge
          readOnly={canonicalReadOnly||recycled}
          readOnlyReason={recycled?'此视图有已回收或暂不支持的草稿记录；请先在待恢复草稿与回收站核对并还原，再继续编辑。':undefined}
          view={view}
          authority={authority}
          session={session}
          onReady={(editor,actions)=>{const citation=citationTargets.register(view.view_id,editor,()=>session.isComposing),candidate=candidateTargets.register(view.view_id,editor,()=>session.isComposing||session.isPreparingAttachment||session.inspect().status==='submitting',actions.enterEditMode);return()=>{citation();candidate();};}}
          onOpenEvidence={openSource}
          onOpenOriginal={onOpenOriginal?openOriginal:undefined}
          onOpenRelated={onOpenRelated?openRelated:undefined}
          adapter={adapter}
          onDraftFlushed={() => {setDraftState(adapter.state());setRecovery(adapter.restorable());}}
          onCommitted={refreshNotes}
          onLocalState={patch=>onViewState?.(view.view_id,patch)}
          onExportCopy={async copy=>{
            const note=await createNote(('冲突副本 · '+copy.title).slice(0,300),undefined,copy.body);
            if(note){setNotice('本地稿已另存为独立笔记；原正文和原草稿保持。');await refreshNotes();}
          }}
        />
      );
    },
    [adapter, authorityOf, createNote, registry,refreshNotes,onViewState,sessionEpoch,citationTargets,candidateTargets,openSource,openOriginal,Boolean(onOpenOriginal),openRelated,Boolean(onOpenRelated),canonicalReadOnly,recovery],
  );

  const restoreDraft = useCallback(
    async (item: RestorableDraft) => {
      const recycleState=draftRecycleState(item.draft);
      if(recycleState!=='active'){
        if(recycleState==='unsupported'){setNotice('此草稿回收记录格式暂不支持，原记录保留。');return;}
        if(item.trashId&&window.paperbusNativeNote&&adapter.restorable().some(other=>!other.trashId&&other.identity.note_id===item.identity.note_id&&other.identity.view_id===item.identity.view_id&&other.identity.base_revision===item.identity.base_revision)){setNotice('本窗口已有新稿，旧稿继续保留在回收站。可把旧稿另存为新笔记，或回主工作台将它还原为独立视图；没有覆盖当前输入。');return;}
        if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请先完成当前输入或待确认操作，再还原草稿。');return;}
        try{
          if(!adapter.restoreRecycled(item))throw Error('记录或保存状态已变化，请刷新后核对。');
          await adapter.flushRecycle();
          if(!adapter.recycleReceiptMatches(item,'active'))throw Error('草稿还原回执尚未匹配。');
          const target=adapter.restoredIdentity(item);
          setNotice(target&&target.view_id!==item.identity.view_id?'原位置已有新稿，旧稿已还原到独立草稿视图；请在列表选择恢复，当前新稿与正文保持。':'已还原草稿；原正文没有被覆盖，可核对后再恢复编辑或另存。');
        }catch(error){setNotice((error instanceof Error?error.message:'还原尚未确认。')+' 原草稿保留，请核对保存状态。');}
        finally{setDraftState(adapter.state());setRecovery(adapter.restorable());}
        return;
      }
      if(hasHistoryRestoreIntent(item.draft)){
        if(readOnlyNow.current){setNotice('当前正文只读，未确认历史恢复；原请求保留。');return;}
        if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请先完成原窗口的输入或待确认操作，再核对历史恢复记录。');return;}
        try{
          const confirmed=await adapter.confirmHistoryRestore(item,request=>window.paperbusWorkspace.saveNote(request));
          if(confirmed.result.status==='saved'){
            await refreshNotes(item.identity.note_id,true);
            setNotice('历史恢复原请求已确认；已读取当前正文。'+(confirmed.cleaned?'待确认记录已清理。':'待确认记录仍保留，请重试草稿保存后核对。'));
          }else setNotice(confirmed.result.message||'历史恢复未确认或存在冲突，原记录保留；可核对正文或另存副本。');
        }catch(error){setNotice((error instanceof Error?error.message:'历史恢复确认失败。')+' 原待确认记录保留，未改用新基线覆盖。');}
        finally{setDraftState(adapter.state());setRecovery(adapter.restorable());}
        return;
      }
      if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请先完成输入法组合或正在提交的操作，再恢复草稿；当前输入保留。');return;}
      if(registry.existingSession(item.identity.view_id)?.isDirty){setNotice('目标视图有尚未处理的新输入，请先保存或另存；未覆盖当前草稿。');return;}
      try{adapter.restore(item);}catch(error){setNotice(error instanceof Error?error.message:'草稿记录尚未确认，当前输入保留。');setRecovery(adapter.restorable());return;}
      const note = notesById.get(item.identity.note_id);
      let restored=false;
      if (!note) {
        setNotice(`已恢复草稿到内存（视图 ${item.identity.view_id}），但该笔记已不在工作区；草稿仍保留在磁盘。`);
      } else if (item.identity.base_revision > note.revision) {
        setNotice(
          `该草稿的基线 rev ${item.identity.base_revision} 比权威 rev ${note.revision} 更新，已保留未自动切换；请核查数据来源。`,
        );
      } else {
        // 关键：把会话钉在草稿自己的旧 base，而不是跟着最新 revision 提交
        registry.restoreAt(
          item.identity.view_id,
          { noteId: note.id, title: note.title, revision: note.revision, body: note.body,manualAnswerAvailable:Boolean(note.manual_answer),origin:noteOriginOf(note,id=>notesById.get(id)) },
          item.identity.base_revision,
        );
        setSessionEpoch(value=>value+1);
        restored=true;
        setNotice(`已恢复草稿：视图 ${item.identity.view_id} · base rev ${item.identity.base_revision}`);
      }
      setRecovery(adapter.restorable());
      return restored;
    },
    [adapter, notesById, registry,refreshNotes],
  );

  const discardDraft = useCallback(
    async (item: RestorableDraft) => {
      if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('当前输入或提交尚未结束，未回收草稿。');return;}
      const accepted = adapter.discard(item);
      if (!accepted) {
        setNotice("草稿记录或保存状态已变化，未回收；请先核对并刷新。");
        setRecovery(adapter.restorable());
        return;
      }
      try {
        await adapter.flushRecycle();
        if(!adapter.recycleReceiptMatches(item,'recycled'))throw Error('Recycle receipt not confirmed');
        setNotice("已移入草稿回收站，可还原；笔记正文和原件保持。");
      } catch {
        setNotice("移入草稿回收站尚未确认，原稿保留；请重试草稿写盘后核对。");
      }
      setDraftState(adapter.state());
      setRecovery(adapter.restorable());
    },
    [adapter,registry],
  );

  const saveAsCopy = useCallback(
    async (item: RestorableDraft) => {
      if(copyInFlight.current)return;
      if(readOnlyNow.current){setNotice('当前正文只读，未另存草稿；原稿保留。');return;}
      if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请先完成输入或待确认操作，再另存草稿；原稿保留。');return;}
      const current=adapter.restorable().find(value=>value.trashId===item.trashId&&value.identity.note_id===item.identity.note_id&&value.identity.view_id===item.identity.view_id&&value.identity.base_revision===item.identity.base_revision);
      if(!current||item.generation<1||current.generation!==item.generation||JSON.stringify(current.draft)!==JSON.stringify(item.draft)){setNotice('这份草稿已变化，请刷新后核对；没有另存旧记录。');return;}
      const captured=structuredClone(item);
      copyInFlight.current=true;setNotice('正在确认草稿副本…');
      try{
        const result=await saveDraftAsNewNote({saveNote:input=>window.paperbusWorkspace.saveNote(input)},captured);
        if(result.status!=='saved'||!result.note){setNotice(result.message??'副本写入尚未确认，原草稿保留，请重试同一份草稿。');return;}
        const note=result.note;
        if(note.entity_type!=='note'||!isValidEntityId(note.id)||note.id===captured.identity.note_id||note.revision!==1||note.title!==draftCopyTitle(captured)||JSON.stringify(note.body)!==JSON.stringify(captured.draft.body))throw Error('草稿副本回执身份或正文不匹配');
        if(window.paperbusNativeNote)await refreshNotes();else await refreshNotes(note.id,true);
        setNotice('草稿已另存为新笔记（原正文未被覆盖），草稿仍保留。');
      }catch(error){setNotice((error instanceof Error?error.message:'草稿副本失败。')+' 副本结果尚未确认，原草稿保留；请重试原记录，不会自动重建另一份副本。');}
      finally{copyInFlight.current=false;}
    },
    [refreshNotes,adapter,registry],
  );

  return {
    canonicalReadOnly,
    retryDrafts,retryPending,
    resolveDraftConflict:async()=>{
      if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment)throw Error('请先完成输入法组合或正在提交的笔记，再处理草稿冲突。');
      try{const result=await journal.resolveConflict(copy=>window.paperbusWorkspace.saveConflictCopy(copy));setNotice(journal.getSnapshot().message);return result;}
      finally{setDraftState(adapter.state());setRecovery(adapter.restorable());}
    },
    prepareViews:async(ids:string[])=>{const ready=()=>!copyInFlight.current&&ids.every(id=>{const s=registry.existingSession(id);return !s||!s.isComposing&&!s.isPreparingAttachment&&s.inspect().status!=='submitting';});if(!ready()){setNotice('此窗口正在组词或保存，请完成后再关闭。');return false;}try{await adapter.flush();setDraftState(adapter.state());return ready();}catch{setNotice('此窗口草稿尚未确认落盘，窗口保留，请重试草稿保存。');return false;}},
    submitView:async(viewId:string)=>{if(canonicalReadOnly){setNotice('当前项目规范正文只读，本地稿保持，未提交。');return false;}const session=registry.existingSession(viewId);if(!session||registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment)return false;try{const ok=await submitNoteSession(session,adapter);setDraftState(adapter.state());setSessionEpoch(n=>n+1);if(ok)await refreshNotes();else setNotice('正文保存未确认或存在冲突；草稿保留，请在原视图处理。');return ok;}catch{setNotice('正文或草稿回执未确认，保留原视图后重试。');return false;}},
    isComposing:()=>registry.isComposing,
    isPreparingAttachment:()=>copyInFlight.current||registry.isPreparingAttachment,
    prepareReading:async()=>{if(copyInFlight.current){setNotice("草稿副本正在确认，请先核对另存结果再切换。");return false;}if(!creation.canNavigate()){setNotice('新建请求正在确认或尚未写盘，请先处理新建确认。');return false;}if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请完成输入法组合或正在提交的笔记，再切换阅读模式。');return false;}try{await adapter.flush();setDraftState(adapter.state());return true;}catch{setNotice('草稿尚未保存，保持当前模式，请重试。');return false;}},
    preparePackage:async()=>{if(copyInFlight.current){setNotice("草稿副本正在确认，研究包尚未开始导出。");return false;}if(!creation.canNavigate()){setNotice('新建请求正在确认或尚未写盘，未开始导出。');return false;}if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment){setNotice('请先完成输入法组词或正在提交的笔记，再导出研究包。');return false;}try{await adapter.flush();setDraftState(adapter.state());return true;}catch{setNotice('草稿保存尚未确认，研究包未导出，请保留编辑后重试。');return false;}},
    prepareProjection:async()=>{if(copyInFlight.current){setNotice("草稿副本正在确认，当前布局保持。");return false;}if(!creation.canNavigate()){setNotice('新建请求正在确认或尚未写盘，当前布局保持。');return false;}if(registry.isComposing||registry.isPreparingAttachment){setNotice('请结束当前输入法组合后再切换布局。');return false;}try{await adapter.flush();setDraftState(adapter.state());return true;}catch{setNotice('草稿保存未确认，保持当前布局，请重试。');return false;}},
    insertCitation:(viewId:string,entry:{id:string;label:string;quote:string;image?:NoteImageAsset})=>canonicalReadOnly?{ok:false as const,message:'当前项目规范正文只读，原笔记与本地稿保持。'}:registry.isComposing?{ok:false as const,message:'请先结束当前输入法组合，再插入引用。'}:citationTargets.insert(viewId,entry),
    insertCandidate:async(viewId:string,input:{noteId:string;record:ManualAnswerRecord;placementId:string},active:()=>boolean)=>{
      if(canonicalReadOnly)throw Error('当前项目规范正文只读，未放入候选，原笔记与本地稿保持。');
      const deadline=Date.now()+2500;while(!candidateTargets.has(viewId)&&active()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
      if(!active())throw Error('项目或视图已切换，未向新项目插入。');
      if(registry.isComposing||registry.isSubmitting||registry.isPreparingAttachment)throw Error('请先完成当前组词或保存，再放入候选。');
      if(!candidateTargets.prepare(viewId))throw Error('目标笔记只读或正处于另一项操作，未修改正文。');
      const renderDeadline=Date.now()+1500;while(!candidateTargets.ready(viewId)&&active()&&Date.now()<renderDeadline)await new Promise(resolve=>setTimeout(resolve,20));
      if(!active())throw Error('项目已切换，未插入旧来源。');
      const session=registry.existingSession(viewId);if(!session)throw Error('目标笔记会话尚未就绪。');
      const inserted=candidateTargets.insert(viewId,input);if(!inserted.ok)throw Error(inserted.message);
      try{const saved=await submitNoteSession(session,adapter);setDraftState(adapter.state());setSessionEpoch(n=>n+1);if(!saved)throw Error('候选在目标笔记草稿中，但正文提交未确认。请保留目标笔记，用同一放置请求重试；不要覆盖冲突稿。');await refreshNotes(session.noteId,true);}
      catch(error){setDraftState(adapter.state());throw error;}
    },
    renderNote,
    createNote,retryCreation,creationState,
    notes,
    refreshNotes,
    draftState,
    recovery,
    restoreDraft,
    discardDraft,
    saveAsCopy,
    notice,
  };
}

/* 单独抽出，避免 renderNote 每次重建组件类型 */
import { NoteTool } from "../tools/NoteTool";
function NoteToolBridge(props: {
  readOnly?:boolean;
  readOnlyReason?:string;
  view: ToolViewInstance;
  authority: NoteAuthority;
  session: ReturnType<NoteSessionRegistry["sessionFor"]>;
  adapter: NoteJournalAdapter;
  onDraftFlushed: () => void;
  onCommitted:()=>Promise<void>;
  onLocalState:NonNullable<import('../tools/NoteTool').NoteToolProps['onLocalState']>;
  onExportCopy:NonNullable<import('../tools/NoteTool').NoteToolProps['onExportConflictCopy']>;
  onReady:NonNullable<import('../tools/NoteTool').NoteToolProps['onReady']>;
  onOpenEvidence:(id:string)=>void;
  onOpenOriginal?:(id:string,pageIndex?:number,assetSha256?:string)=>void;
  onOpenRelated?:(view:ToolViewInstance)=>void;
}) {
  const { view, authority, session, adapter, onDraftFlushed } = props;
  return (
    <NoteTool
      readOnly={props.readOnly}
      readOnlyReason={props.readOnlyReason}
      view={view}
      note={authority}
      session={session}
      onReady={props.onReady}
      onCanonicalRestored={props.onCommitted}
      onRecycleDraft={async()=>{
        const before=session.inspect(),record=session.draftRecord();
        if(!record||session.isComposing||before.status==='submitting')throw Error('当前稿尚不可回收，请保留输入。');
        try{
          if(adapter.hasPendingRecycle(session)){
            if(!await adapter.retryRecycle(session))throw Error('原回收请求尚未匹配，当前输入保留。');
            return true;
          }
          if(adapter.alreadyRecycled(session))return true;
          if(!adapter.syncSession(session))throw Error('当前草稿尚未被写盘日志接收。');
          await adapter.flush();
          if(session.inspect().generation!==before.generation||session.isComposing)throw Error('回收准备期间又有输入，新输入保留；请重新核对。');
          const item=adapter.restorable().find(value=>value.identity.note_id===record.note_id&&value.identity.view_id===record.view_id&&value.identity.base_revision===record.base_revision);
          if(!item||JSON.stringify(item.draft.body)!==JSON.stringify(record.body)||JSON.stringify(item.draft.selection)!==JSON.stringify(record.selection)||item.draft.idempotency_key!==record.idempotency_key)throw Error('实际草稿写盘回执未匹配，原输入保留。');
          if(!adapter.discard(item))throw Error('当前草稿状态已变化，未回收。');
          await adapter.flushRecycle();
          if(!adapter.recycleReceiptMatches(item,'recycled'))throw Error('回收结果尚未确认，原输入保留。');
          return true;
        }finally{onDraftFlushed();}
      }}
      beforeHistoryRestore={async(request,targetRevision)=>{
        try{return await adapter.prepareHistoryRestore(session,request,targetRevision);}finally{onDraftFlushed();}
      }}
      afterHistoryRestore={async(request,result,capture)=>{
        try{return await adapter.completeHistoryRestore(capture as RestorableDraft,request,result);}finally{onDraftFlushed();}
      }}
      onOpenEvidence={props.onOpenEvidence}
      onOpenOriginal={props.onOpenOriginal}
      onOpenRelated={props.onOpenRelated}
      onLocalState={props.onLocalState}
      onExportConflictCopy={props.onExportCopy}
      onDraftChanged={() => {
        adapter.syncSession(session);
        void adapter.flush().then(onDraftFlushed).catch(() => onDraftFlushed());
      }}
      beforeCommit={async () => {
        // Capture only after the current draft has a durable generation.
        // Otherwise a fast canonical save leaves generation zero recovery debris.
        if (!adapter.syncSession(session)) throw new Error("Draft journal is not ready for this note draft");
        await adapter.flush();
        return adapter.captureForCommit(session);
      }}
      afterCommit={(outcome, capture) => {
        const o = outcome as { status: string; result?: { note?: { body?: unknown } } } | undefined;
        if(o?.status==='saved'&&o.result?.note)void props.onCommitted();
        const c = capture as { identity: { note_id: string; view_id: string; base_revision: number }; generation: number; bodyKey: string } | null;
        if (!o || !c || o.status !== "saved" || !o.result?.note) return;
        // 回执正文必须与捕获的草稿一致，才允许清理磁盘草稿
        const receiptBodyKey = JSON.stringify([o.result.note.body, session.inspect().selection ?? null]);
        if (receiptBodyKey !== c.bodyKey) return;
        adapter.confirmCommitted(c);
        void adapter.flush().then(onDraftFlushed).catch(() => onDraftFlushed());
      }}
    />
  );
}
