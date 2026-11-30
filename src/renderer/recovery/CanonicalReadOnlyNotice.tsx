import type {WorkspaceSnapshot} from '../../shared/workspace-api';

export function CanonicalReadOnlyNotice({compatibility}:{compatibility:WorkspaceSnapshot['compatibility']}){
 if(!compatibility?.readOnly)return null;
 const invalid=compatibility.invalidTimestampEntityIds??[],ids=compatibility.unsupportedEntityIds;
 return <div role="alert" data-testid="workspace-format-readonly" style={{padding:'12px 18px',background:'#fff4dc',color:'#714709'}}>
  {invalid.length>0?<p>项目有 {invalid.length} 条记录的时间戳不符合当前支持的格式，规范正文已只读保护。原始时间与正文没有被改写；可识别的已有内容仍可查看。</p>:<p>项目包含当前版本无法识别的资料格式，规范正文已只读保护。原始记录与本地编辑保留。</p>}
  <p>请保留项目原文件，使用兼容版本或原导入材料核对。不要手动改写项目文件；本次没有自动迁移或删除记录。</p>
  <details><summary>查看需要核对的记录（{ids.length}）</summary>
   <ul>{ids.slice(0,20).map(id=><li key={id}>{id}{invalid.includes(id)?' · 时间戳需核对':''}</li>)}</ul>
   {ids.length>20&&<p>此处显示前20条，其余 {ids.length-20} 条仍在只读保护范围内。</p>}
  </details>
 </div>;
}
