import {isValidEntityId} from '../../shared/domain';
/** Resolve the reference identity after the requested view mounts, without
 * changing the document, selection, reading mode or canonical revision. */
export function revealNoteCitation({viewId,evidenceId,active}:{viewId:string;evidenceId:string;active:()=>boolean}):Promise<void>{
 if(!isValidEntityId(viewId)||!isValidEntityId(evidenceId))return Promise.reject(Error('引用目标身份无效。'));
 return new Promise((resolve,reject)=>{
  const finish=(error?:Error)=>{observer.disconnect();clearTimeout(timeout);error?reject(error):resolve();};
  const attempt=()=>{if(!active()){finish(Error('项目已切换，未跳转旧引用。'));return;}const root=Array.from(document.querySelectorAll<HTMLElement>('.note-tool[data-view-id]')).find(node=>node.dataset.viewId===viewId&&!node.closest('[hidden]'));
   const reference=root&&Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-evidence-id]')).find(node=>node.dataset.evidenceId===evidenceId&&!node.closest('[hidden]'));if(!reference)return;
   reference.scrollIntoView?.({block:'center',inline:'nearest'});reference.focus({preventScroll:true});finish();
  };
  const observer=new MutationObserver(attempt),timeout=setTimeout(()=>finish(Error('笔记已打开，但当前稿中没有找到这条引用；可能已删除或仍在加载，请核对笔记内容。')),2500);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-evidence-id']});attempt();
 });
}
