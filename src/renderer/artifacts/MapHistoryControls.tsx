import type{KeyboardEvent,ReactNode}from'react';
type State={canUndo:boolean;canRedo:boolean;pending:boolean;message:string};
export function MapHistoryControls({state,onUndo,onRedo,children}:{state:State;onUndo:()=>void;onRedo:()=>void;children:ReactNode}){
 function key(event:KeyboardEvent<HTMLDivElement>){
  if(event.altKey||!(event.ctrlKey||event.metaKey)||event.nativeEvent.isComposing||event.keyCode===229)return;
  const target=event.target;if(target instanceof Element&&target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'))return;
  const key=event.key.toLowerCase(),redo=key==='y'||key==='z'&&event.shiftKey;if(key!=='z'&&key!=='y')return;
  event.preventDefault();event.stopPropagation();if(state.pending)return;if(redo){if(state.canRedo)onRedo();}else if(state.canUndo)onUndo();
 }
 return<div className="map-history-scope" onKeyDownCapture={key}>
  <div className="map-history-toolbar nodrag" role="toolbar" aria-label="导图撤销与重做">
   <button aria-label="撤销图修改" title="撤销图修改（Ctrl+Z）" disabled={!state.canUndo||state.pending} onClick={onUndo}>↶ 撤销</button>
   <button aria-label="重做图修改" title="重做图修改（Ctrl+Shift+Z / Ctrl+Y）" disabled={!state.canRedo||state.pending} onClick={onRedo}>↷ 重做</button>
   <small>本窗口 · 本次打开；缩放和平移不撤销</small>
  </div>
  {state.message&&<p className="map-history-message" role="status">{state.message}</p>}
  {state.pending&&<p className="map-history-message" role="status">正在确认图的撤销或重做，确认前暂停其他图修改。</p>}
  {children}
 </div>;
}
