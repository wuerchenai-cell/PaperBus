import {WorkbenchIcon} from './WorkbenchIcons';
import './workspace-welcome.css';

/** Shared with Help. Explains actual ownership; it creates no sample content. */
export function WorkspaceObjectGuide(){
 return <dl className="wb-object-guide">
  <div><dt>资料库</dt><dd>保存原文、成果和笔记。关闭阅读窗口后，资料仍能从这里找回。</dd></div>
  <div><dt>画布</dt><dd>摆放这次要对照的内容，按自己的阅读顺序组合和调整大小。</dd></div>
  <div><dt>独立视图</dt><dd>同一资料可重复打开，各自保留页码、倍率和位置；原资料共享。</dd></div>
 </dl>;
}

export function WorkspaceWelcome({hasResources,disabled,onCommand,onLibrary,onDismiss}:{
 hasResources:boolean;disabled:boolean;onCommand:(id:'file.import'|'file.package'|'file.agent')=>void;onLibrary:()=>void;onDismiss:()=>void;
}){
 return <section className="wb-workspace-welcome nodrag nowheel nopan" role="region" aria-label="开始阅读提示">
  <header><div><small>阅读工作台</small><h2>{hasResources?'把需要的内容放回画布':'从一篇文献开始'}</h2></div>
   <button type="button" className="wb-welcome-dismiss" aria-label="收起开始提示" title="收起提示；可从帮助→开始使用重看" onClick={onDismiss}><WorkbenchIcon name="close" size={15}/></button>
  </header>
  <p>{hasResources?'从资料库双击打开，或拖到画布再开一个独立视图。也可以导入新的资料。':'把本地文献拖到这片画布，或从下面选择导入。先读原文，再按需要添加讲解和笔记。'}</p>
  <div className="wb-welcome-actions">
   <button type="button" className="wb-welcome-primary" disabled={disabled} onClick={()=>onCommand('file.import')}><WorkbenchIcon name="pdf" size={19}/>导入资料…</button>
   <button type="button" disabled={disabled} onClick={()=>onCommand('file.package')}><WorkbenchIcon name="html" size={19}/>导入成果包…</button>
  </div>
  <div className="wb-welcome-secondary">
   <button type="button" onClick={onLibrary}>打开资料库</button>
   <button type="button" disabled={disabled} onClick={()=>onCommand('file.agent')}>让 Agent 准备（可选）</button>
  </div>
  {disabled&&<p role="status">请先完成工作区读取或处理当前保存，再开始导入。</p>}
  <WorkspaceObjectGuide/>
  <small>关闭视图只收起窗口；删除资料使用资料库的回收站。提示可从“帮助→开始使用”重看。</small>
 </section>;
}
