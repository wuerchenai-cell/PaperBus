import{useSyncExternalStore}from'react';
import type{QuestionSource}from'../../shared/evidence-question-api';
import type{ManualQuestionSession}from'./ManualQuestionSession';

export function ManualQuestionCopyPanel({source,question,session,locked}:{source:QuestionSource;question:string;session:ManualQuestionSession;locked:boolean}){
 useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
 const state=session.entry(source),disabled=locked||session.busy;
 return <section className="pb-manual-question" aria-label="人工预览与复制">
  <strong>复制到你使用的 AI</strong>
  <p>预览完整内容后复制，再到网页自行粘贴、核对并发送。</p>
  <label>提问范围<select aria-label="提问范围" disabled={disabled} value={state.mode} onChange={e=>session.update(source,{mode:e.target.value as 'excerpt'|'context'})}>
   <option value="excerpt">仅这条摘录与问题</option><option value="context">摘录 + 我填写的上下文</option>
  </select></label>
  {state.mode==='context'&&<label>自选上下文<textarea aria-label="自选上下文" rows={4} maxLength={40000} disabled={disabled} value={state.contextText} placeholder="只填写本次愿意交给 AI 的补充说明，可先裁剪。" onChange={e=>session.update(source,{contextText:e.target.value})}/><small>不会自动读取其他笔记或整篇论文；附加文件由你在网页主动选择。</small></label>}
  <div className="pb-question-actions"><button disabled={disabled||!question.trim()||state.mode==='context'&&!state.contextText.trim()} onClick={()=>void session.prepare(source,question)}>预览待复制文本</button><button disabled={disabled||!state.preview} onClick={()=>void session.copy(source)}>复制已预览文本</button></div>
  {state.preview&&<details className="pb-manual-preview" open><summary>完整待复制文本 · {state.mode==='context'?'含自选上下文':'纯摘录'}</summary><pre aria-label="完整待复制文本">{state.preview.text}</pre></details>}
  {state.notice&&<p role="status" className="pb-question-notice">{state.notice}</p>}
 </section>;
}
