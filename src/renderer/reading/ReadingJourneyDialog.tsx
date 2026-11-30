import {useReadingAction} from './useReadingAction';
import {useModalFocus} from '../ui/useModalFocus';
import {checkpointForPaper} from '../../shared/reading-continuity';
import {readingDecision,readingDecisionLabels,type ReadingDecisionRecord} from '../../shared/reading-decision';
import{ReadingContinuityPanel,type ReadingContinuityControls}from'./ReadingContinuityPanel';
import{useEffect,useRef,useState}from'react';import type{PaperAsset}from'../../shared/workspace-api';import type{ResourceLibraryApi,ResourceLibrarySnapshot}from'../../shared/resource-library-api';import type{ResourceOpenRequest}from'../../shared/reading-package-api';import{readingJourney,type ReadingGoal}from'./reading-journey';import{WorkbenchIcon}from'../workbench/WorkbenchIcons';import'./reading-journey.css';import{paperDisplays}from'../library/paper-display';
import type {NoteRecord} from '../../shared/workspace-api';
import {skimPreview} from './skim-preview';
export function ReadingJourneyDialog({papers,notes=[],paperId,onSelect,api,onOpen,onClose,onAgent,onNote,continuity,onGoalChange,decisions}:{papers:readonly PaperAsset[];notes?:readonly NoteRecord[];paperId:string;onSelect:(id:string)=>void;api:Pick<ResourceLibraryApi,'listResourceLibrary'>;onOpen:(request:ResourceOpenRequest)=>Promise<void|boolean>;onClose:()=>void;onAgent:()=>void;onNote:()=>void|boolean|Promise<void|boolean>;continuity?:ReadingContinuityControls;decisions?:readonly ReadingDecisionRecord[];onGoalChange?:(paperId:string,goal:ReadingGoal)=>void}){
 const selectedPaper=papers.find(paper=>paper.paperVersionId===paperId),checkpoint=continuity&&selectedPaper;
 const saved=checkpoint&&checkpointForPaper(continuity!.checkpoints,continuity!.checkpoint,paperId,checkpoint.sha256);
 const[goal,setGoal]=useState<ReadingGoal>(saved?.goal??'overview'),[snapshot,setSnapshot]=useState<ResourceLibrarySnapshot|null>(null),[loadMessage,setLoadMessage]=useState(''),[epoch,setEpoch]=useState(0);
 const goalIdentity=paperId+':'+(selectedPaper?.sha256??''),goalChoice=useRef({identity:goalIdentity,touched:false});
 useEffect(()=>{goalChoice.current={identity:goalIdentity,touched:false};setGoal(saved?.goal??'overview');},[goalIdentity]);
 useEffect(()=>{if(goalChoice.current.identity===goalIdentity&&!goalChoice.current.touched)setGoal(saved?.goal??'overview');},[goalIdentity,saved?.goal]);
 const[pane,setPane]=useState<'continue'|'questions'|'resources'>(continuity?'continue':'resources');
 const action=useReadingAction(goalIdentity,api),[childBusy,setChildBusy]=useState(false),locked=action.busy||childBusy,message=action.message;
 useEffect(()=>{setChildBusy(false);},[goalIdentity]);
 const dialog=useRef<HTMLElement>(null);
 useModalFocus(dialog,true,()=>{if(!locked&&!action.isRunning())onClose();});
 useEffect(()=>{
  let accepting=true;
  setSnapshot(null);setLoadMessage('');
  const timeout=setTimeout(()=>{
   if(!accepting)return;
   accepting=false;
   setLoadMessage('阅读成果读取尚未完成，原资料保留；可重试读取或从资料库打开。');
  },6000);
  void Promise.resolve().then(()=>{
   if(!accepting)return null;
   return api.listResourceLibrary();
  }).then(snapshot=>{
   if(!accepting)return;
   if(!snapshot||!('resources'in snapshot))throw Error('Unavailable');
   clearTimeout(timeout);setSnapshot(snapshot);
  }).catch(()=>{
   if(!accepting)return;
   clearTimeout(timeout);
   setLoadMessage('阅读成果暂未读取。原资料保留，可重试读取或从资料库打开。');
  });
  return()=>{accepting=false;clearTimeout(timeout);};
 },[api,epoch]);
 function createNote(){if(childBusy)return;return action.run(onNote,{failure:'笔记操作尚未确认，已有正文和输入保留；请核对后重试。',...(continuity?{onSuccess:onClose}:{})});}
 function open(request:ResourceOpenRequest){if(childBusy)return;return action.run(()=>onOpen(request),{failure:'内容尚未打开。请先确认草稿或布局保存，再重试；已有资料保留。',onSuccess:onClose});}
 const displays=paperDisplays(papers,snapshot);const selected=papers.find(p=>p.paperVersionId===paperId),steps=snapshot&&selected?readingJourney(snapshot,paperId,goal):[];
 const decision=selected?readingDecision(decisions,{paperVersionId:selected.paperVersionId,assetSha256:selected.sha256}):null;
 return<div className="pb-agent-backdrop"><section ref={dialog} className="pb-agent-dialog pb-reading-journey" role="dialog" aria-modal="true" aria-label="阅读路线" tabIndex={-1} data-native-overlay="true"><header><div><small>从问题到理解</small><h2>阅读路线</h2></div><button type="button" disabled={locked} onClick={onClose} aria-label="关闭阅读路线">关闭</button></header><p>先选这次要解决的问题，再打开需要的内容。路线可以跳过；所有成果仍独立保存在资料库。</p>
 <label className="pb-journey-paper">当前论文<select aria-label="阅读路线论文" value={selected?.paperVersionId??''} disabled={locked||!papers.length} onChange={e=>onSelect(e.target.value)}>{!papers.length&&<option value="">先导入文献</option>}{papers.map(p=><option value={p.paperVersionId} key={p.paperVersionId} title={displays.get(p.paperVersionId)?.description}>{displays.get(p.paperVersionId)?.label??p.fileName}</option>)}</select></label>
 {decision&&<p className="pb-reading-last">本篇阅读安排 · {readingDecisionLabels[decision.value]}</p>}
 <div role="group" aria-label="阅读目的" className="pb-journey-goals">{([['overview','先抓主线'],['method','看懂方法'],['evidence','核对证据']]as const).map(([id,label])=><button key={id} type="button" disabled={locked} aria-pressed={goal===id} onClick={()=>{goalChoice.current.touched=true;setGoal(id);onGoalChange?.(paperId,id);}}>{label}</button>)}</div>
 {continuity&&<nav className="pb-reading-pane-switch" role="group" aria-label="阅读工作台视图">{([['continue','继续阅读'],['questions','本篇疑问'],['resources','阅读资料']]as const).map(([id,label])=><button key={id} type="button" aria-pressed={pane===id} disabled={locked} onClick={()=>setPane(id)}>{label}</button>)}</nav>}
 {continuity&&pane!=='resources'&&<ReadingContinuityPanel key={goalIdentity+':'+pane} mode={pane} controls={continuity} papers={papers} paperId={paperId} notes={notes} onDone={onClose} onBusy={setChildBusy} onStartOriginal={async()=>{const request=steps.find(step=>step.role==='original')?.choices[0]?.request;if(!request)throw Error('Original unavailable');return onOpen(request);}}/>}
 {(!continuity||pane==='resources')&&<> {!selected?<p>从系统拖入论文或阅读包，确认导入后即可开始；也可先导出Agent制作说明。</p>:!snapshot&&!loadMessage?<p role="status">正在读取本篇已有成果…</p>:<ol className="pb-journey-steps">{steps.map(step=><li key={step.role}>
   <span className="pb-journey-step-icon"><WorkbenchIcon name={{original:'pdf',skim:'note',deep:'note',map:'grid',interactive_html:'html'}[step.role]}/></span>
   <div><h3>{step.label}</h3><p>{step.question}</p>
     {step.choices.length?step.choices.map((choice,i)=>{
       const preview=step.role==='skim'&&snapshot?skimPreview(snapshot,selected,choice.request,notes):null;
       return <div className="pb-journey-choice" key={paperId+':'+choice.request.resource.entity_id+':'+(preview?.revision??'')}>
         <button type="button" disabled={locked} title={choice.title} onClick={()=>void open(choice.request)} aria-label={'打开 '+step.label+(i?' '+(i+1):'')} aria-describedby={'journey-context-'+step.role+'-'+i}><strong>{choice.title}</strong><small className="pb-journey-context" id={'journey-context-'+step.role+'-'+i}>{choice.context}</small></button>
         {preview&&<details className="pb-journey-preview">
           <summary>快览开头</summary>
           <small>摘自本篇粗读 · 已保存正文 · 修订 {preview.revision}{preview.unreviewed?' · 外部成果，未核验':''}</small>
           {preview.blocks.map((block,index)=>block.kind==='heading'?<strong key={index}>{block.text}</strong>:<p key={index}>{block.text}</p>)}
           <small>完整论述、图表和原文出处见粗读正文。</small>
         </details>}
       </div>;
     }):<span className="pb-journey-missing">本篇尚未提供，可跳过或请Agent补充</span>}
   </div>
 </li>)}</ol>}</>}
 {loadMessage&&<p role="alert">{loadMessage}<button type="button" disabled={locked} onClick={()=>setEpoch(e=>e+1)}>重试读取</button></p>}
 {message&&<p role="alert">{message}</p>}
 <details className="pb-journey-check"><summary>怎样判断自己看懂了？</summary><p>能否用自己的话说明问题、方法为什么成立、证据和适用条件？不必强行答完；把仍不懂的地方记下来，回原文或请Agent补充。</p></details>
 <footer><button type="button" disabled={locked||!selected} onClick={()=>void createNote()}>记下理解与疑问</button><button type="button" disabled={locked} onClick={onAgent}>准备Agent阅读任务</button></footer></section></div>;
}
