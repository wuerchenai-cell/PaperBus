import type {NoteCreationState} from './NoteCreationSession';

export function NoteCreationNotice({state,onRetry}:{state:NoteCreationState;onRetry:()=>Promise<unknown>}){
 if(!state.request&&state.status!=='error')return null;
 return <section className="wb-source-message" aria-label="新建笔记确认">
  <strong>{state.busy?'正在确认新建笔记':state.request?'有一次新建尚待确认':'未能新建笔记'}</strong><p role="status">{state.message}</p>
  {(state.request||!state.recoveryLoaded)&&<button type="button" disabled={state.busy} onClick={()=>void onRetry()}>{state.request?'重试确认这次新建':'重试读取新建恢复记录'}</button>}
  {state.request&&<details data-native-overlay="true"><summary>查看保留的新建请求</summary><p>题名：{state.request.request.title}。{state.durable?'恢复请求已确认写盘；下次打开不会自动执行。':'恢复请求尚未确认写盘，请保留窗口或手动复制请求。'}</p><textarea readOnly aria-label="未确认新建笔记请求" value={JSON.stringify(state.request,null,2)} rows={6}/></details>}
 </section>;
}
