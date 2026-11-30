import{CanvasShortcutSettings}from'./CanvasShortcutSettings';import type{CanvasShortcuts}from'../../shared/canvas-shortcuts';
import{useEffect,useRef,useState}from'react';
import {useDialogKeyboard} from './useDialogKeyboard';
import {LocalReadTimeout,withLocalReadDeadline} from '../async/local-read-deadline';
import {RemovalActionGuide} from './RemovalActionGuide';
import {WorkspaceObjectGuide} from '../workbench/WorkspaceWelcome';
import {ThirdPartyNotices} from './ThirdPartyNotices';
import {UiProblemHistory} from '../recovery/UiProblemHistory';
export function DesktopHelp({kind,onClose,shortcuts,onShortcuts}:{kind:'start'|'about'|'feedback'|'shortcuts';onClose:()=>void;shortcuts?:CanvasShortcuts;onShortcuts?:(map:CanvasShortcuts)=>Promise<boolean>}){const[version,setVersion]=useState('读取中'),[feedback,setFeedback]=useState('');
 const dialog=useRef<HTMLElement>(null),feedbackInput=useRef<HTMLTextAreaElement>(null);
 const generation=useRef(0),composing=useRef(false);
 const [closeQuestion,setCloseQuestion]=useState<number|null>(null);
 const [versionAttempt,setVersionAttempt]=useState(0),[versionReadError,setVersionReadError]=useState('');
 const confirmFeedbackClose=closeQuestion!==null&&closeQuestion===generation.current;
 const keepEditing=()=>{setCloseQuestion(null);feedbackInput.current?.focus({preventScroll:true});};
 const requestClose=()=>{
  if(composing.current)return;
  if(kind==='feedback'&&feedback.trim()){setCloseQuestion(generation.current);return;}
  onClose();
 };
 const discardAndClose=()=>{
  if(composing.current||closeQuestion===null||closeQuestion!==generation.current)return;
  generation.current+=1;setCloseQuestion(null);onClose();
 };
 const editFeedback=(text:string)=>{generation.current+=1;setCloseQuestion(null);setFeedback(text);};
 const keyboard=useDialogKeyboard(dialog,()=>{if(confirmFeedbackClose)keepEditing();else requestClose();});
 useEffect(()=>{if(confirmFeedbackClose)dialog.current?.querySelector<HTMLElement>('[data-keep-feedback]')?.focus({preventScroll:true});},[confirmFeedbackClose]);
 useEffect(()=>{
  let live=true;setVersion('读取中');setVersionReadError('');
  void withLocalReadDeadline(()=>window.paperbusWorkspace.getAgentCapabilities()).then(value=>{
   if(live)setVersion(value.softwareVersion);
  }).catch(error=>{
   if(!live)return;
   setVersion('未确认');setVersionReadError(error instanceof LocalReadTimeout?'版本读取超时，请重试。':'版本暂时无法读取，请重试。');
  });
  return()=>{live=false;};
 },[versionAttempt]);
 const versionNotice=versionReadError&&<p role="status">{versionReadError}<button type="button" onClick={()=>setVersionAttempt(value=>value+1)}>重新读取版本</button></p>;
 if(kind==='shortcuts')return<CanvasShortcutSettings value={shortcuts} onSave={onShortcuts??(async()=>false)} onClose={onClose}/>;return <div className="pb-agent-backdrop"><section ref={dialog} tabIndex={-1} onCompositionStartCapture={()=>{composing.current=true;}} onCompositionEndCapture={()=>{composing.current=false;}} onKeyDownCapture={event=>{if(!composing.current)keyboard(event);}} className="pb-agent-dialog" role="dialog" aria-modal="true" aria-label={kind==='start'?'开始使用':kind==='about'?'关于PaperBus':'记录问题与反馈'}><header><h2>{kind==='start'?'开始使用':kind==='about'?'关于 PaperBus':'记录问题与反馈'}</h2><button type="button" onClick={requestClose}>关闭</button></header>{kind==='start'?<><WorkspaceObjectGuide/><RemovalActionGuide/><p>可以直接导入文献开始阅读；需要更多解释时，再按需使用外部 Agent。</p><ol><li>把PDF、PNG/JPEG、TXT、Markdown或受支持的DOCX拖到自由画布；查看逐项回执，原件保留。</li><li>需要补充讲解时（可选），从“Agent制作与任务”取得说明或准备一/两篇阅读工作包，交给你使用的外部Agent。</li><li>把Agent完成的成果目录或ZIP拖入，先预览、确认入库，再从资料库摆放需要的成果。</li><li>资料库单击选择、双击或Enter打开；拖到画布再开独立视图。Delete移除选中的画布窗口；资料行的⋯或右键菜单可移入回收站。关闭视图不删资料，复制正文另建独立笔记。</li><li>交互HTML用于离线解释，浏览器用于网页搜索或网页AI。布局、草稿与正文分别保存；遇到冲突先保留本地内容。</li></ol><p>顶部可完全收起或展开侧栏（Ctrl+Alt+B）。PDF默认连续滚动，可在排版中改为单页或双页；Ctrl+滚轮只调整当前内容。画布：空白处滚轮缩放，中键、右键或空格拖动平移；K适应全部，F适应所选，Enter聚焦，Ctrl+D再开独立视图，Ctrl+Z/Y撤销重做移动或关闭。可在工具菜单中设置画布专用快捷键并恢复默认；以设置为准。正文滚轮只滚正文；Ctrl+滚轮调整当前PDF或阅读字号。窗口拖动接近边缘/中心会轻吸附；按住Alt临时绕过，也可在画布右上角关闭。概念图先读关系和理由，按需切总览；关系排布只改展示，不改旧图数据。所选概念和阅读方式按独立视图保留。</p><p>选中正文里的图号，点击“查图表 / 提问”，在查找区域确认图号并主动查找。找到的是文字层中的图注线索，请回原文核对图号、图片与完整图注；扫描件可能没有可用文字层。旧笔记显示“原件待核对”时，请先核实打开的文件。</p><p>阅读包的PNG/JPEG图片需声明为本篇附件，再用相对路径插入Markdown。软件绑定真实资产；编辑周围文字会保留图片身份。交互讲解可提供“查看原文第几页”按钮，页码按文件物理顺序核对。</p><p>外部结论默认未核验；菜单不可用项需先选择合法目标或完成当前保存。</p></>:kind==='about'?<><p>PaperBus · Windows本地研究工作台</p><p>软件版本：{version}</p>{versionNotice}<p>论文成果包：paperbus-reading v1。研究包用于备份恢复；Agent工作包用于交接输入；三者用途不同。</p><p>外部Agent协作不要求云模型API。资料和网页账号不会因打开帮助而上传。</p><ThirdPartyNotices/></>:<><p>记录“做了什么、期待什么、实际发生什么”，可附软件版本与回执错误码。此文本只在本窗口，关闭前请自行复制；不会自动上传或联系他人。</p><textarea ref={feedbackInput} aria-label="问题记录" rows={9} value={feedback} onChange={e=>editFeedback(e.target.value)} placeholder="操作步骤：\n期待：\n实际：\n版本与错误码："/><p>版本：{version}</p>{versionNotice}<UiProblemHistory/></>}{confirmFeedbackClose&&<section className="pb-help-discard" role="alertdialog" aria-label="保留本次问题记录"><p>这段问题记录尚未保存。可以继续编辑或自行复制；只有明确放弃才会关闭，不会自动复制或上传。</p><button type="button" data-keep-feedback onClick={keepEditing}>继续编辑</button><button type="button" onClick={discardAndClose}>放弃本次记录并关闭</button></section>}</section></div>;}
