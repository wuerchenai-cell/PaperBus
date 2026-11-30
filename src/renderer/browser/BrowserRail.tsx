import './browser-workbench.css';
export type BrowserRailProps={count:number;onRestore:()=>void;onClose?:()=>void};
/** A sibling marker for parked live pages; it never participates in canvas geometry. */
export function BrowserRail({count,onRestore,onClose}:BrowserRailProps){
 if(count<1)return null;
 return <aside className="pb-browser-rail" aria-label="已收起的浏览器"><button type="button" aria-label="展开浏览器" title={`展开浏览器 · ${count} 个标签，保留当前网页`} onClick={onRestore}><span aria-hidden="true">‹</span><span className="pb-browser-rail-label" aria-hidden="true">网页</span><small aria-label={`${count} 个标签`}>{count}</small></button>{onClose&&<button type="button" aria-label="关闭浏览器" title="关闭浏览器并销毁网页现场" onClick={onClose}>×</button>}</aside>;
}
