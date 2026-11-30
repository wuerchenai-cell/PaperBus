export const recoveryPickerPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>逐项找回项目资料</title><style>
*{box-sizing:border-box}body{font:15px/1.55 system-ui;margin:0;color:#172838;background:#f8fafb;display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100vh}
header,footer{padding:16px 24px;background:white}h1{font-size:21px;margin:0}p{margin:5px 0}main{overflow:auto;padding:8px 20px}
label{display:flex;align-items:center;gap:10px;background:white;padding:9px 12px;border-bottom:1px solid #dce3e8}label[hidden]{display:none}
label span{min-width:0;overflow-wrap:anywhere;flex:1}small{color:#486072}
footer{display:flex;align-items:center;gap:8px;border-top:1px solid #dce3e8;flex-wrap:wrap}button{padding:6px 11px;font:inherit;cursor:pointer}
#back{margin-left:auto}#save{background:#24518a;color:white;border:1px solid #24518a;border-radius:4px}button:disabled{opacity:.55}
input[type=checkbox]{width:17px;height:17px}input[type=search]{width:100%;padding:6px 8px;margin-top:7px;font:inherit}nav{display:flex;gap:6px;margin-top:5px}
</style></head><body>
<header><h1>选择要找回的资料</h1><p>选择需要保留的资料，另存到项目外。笔记可直接阅读，研究目标、比较矩阵等保留原始 JSON。</p>
<small id="summary"></small><nav><button id="newer">较新修订</button><button id="older">更早修订</button></nav>
<details id="issues" hidden><summary>查看无法读取的记录</summary><ul style="max-height:7em;overflow:auto"></ul></details>
<label id="trash-option" hidden><input type="checkbox" id="trash">显示已删除记录</label>
<input type="search" id="search" aria-label="查找待恢复的资料" placeholder="按标题或类型查找"></header>
<main aria-label="可恢复的资料"><p id="empty" hidden>没有匹配的资料</p></main>
<footer><button id="all">全选当前列表</button><button id="none">清空选择</button>
<span aria-live="polite" id="count"></span><button id="back">返回</button><button id="save">选择保存位置…</button></footer>
</body></html>`;

export type PickerInput = {
  summary:string; hasOlder:boolean; hasNewer:boolean;
  issues?:{id:string;reason:string}[];
  rows:{title:string; description:string; checked:boolean; deleted?:boolean}[];
};
export type PickerChoice = number[]|'older'|'newer'|null;

/** Also executed in the isolated picker. Keep this function self-contained. */
export function bindRecoveryPicker(doc:Document, input:PickerInput):Promise<PickerChoice>{
  const button=(id:string)=>doc.getElementById(id) as HTMLButtonElement;
  doc.getElementById('summary')!.textContent=input.summary;
  const main=doc.querySelector('main')!,search=doc.getElementById('search') as HTMLInputElement;
  const trash=doc.getElementById('trash') as HTMLInputElement;
  doc.getElementById('trash-option')!.hidden=!input.rows.some(row=>row.deleted);
  if(input.issues?.length){
    const details=doc.getElementById('issues')!,list=details.querySelector('ul')!;
    for(const issue of input.issues){const li=doc.createElement('li');li.textContent=issue.id+' · '+issue.reason;list.append(li);}
    details.hidden=false;
  }
  const fragment=doc.createDocumentFragment();
  const rows=input.rows.map((row,index)=>{
    const label=doc.createElement('label'),check=doc.createElement('input');
    check.type='checkbox';check.checked=row.checked&&!row.deleted;label.hidden=!!row.deleted;
    const title=doc.createElement('span'),type=doc.createElement('small');
    title.textContent=row.title;type.textContent=row.description;
    label.append(check,title,type);fragment.append(label);
    return {index,check,label,deleted:!!row.deleted,term:(row.title+' '+row.description).toLocaleLowerCase()};
  });
  main.append(fragment);
  search.hidden=rows.length<12;
  button('older').hidden=!input.hasOlder;button('newer').hidden=!input.hasNewer;
  const selected=()=>rows.filter(r=>r.check.checked).map(r=>r.index);
  const update=()=>{
    const count=selected().length;
    doc.getElementById('count')!.textContent='已选 '+count+' 项';
    button('save').disabled=!count;
    doc.getElementById('empty')!.hidden=rows.some(r=>!r.label.hidden);
  };
  const filter=()=>{
    const term=search.value.trim().toLocaleLowerCase();
    for(const row of rows){
      row.label.hidden=(!trash.checked&&row.deleted)||!row.term.includes(term);
      if(row.deleted&&!trash.checked)row.check.checked=false;
    }
    update();
  };
  search.oninput=filter;trash.onchange=filter;
  main.onchange=update;
  button('all').onclick=()=>{for(const r of rows)if(!r.label.hidden)r.check.checked=true;update();};
  button('none').onclick=()=>{for(const r of rows)r.check.checked=false;update();};
  update();button('back').focus();
  return new Promise(resolve=>{
    button('save').onclick=()=>{if(!button('save').disabled)resolve(selected());};
    button('back').onclick=()=>resolve(null);
    if(input.hasOlder)button('older').onclick=()=>resolve('older');
    if(input.hasNewer)button('newer').onclick=()=>resolve('newer');
    doc.addEventListener('keydown',(e:{key:string;isComposing:boolean})=>{if(e.key==='Escape'&&!e.isComposing)resolve(null);});
  });
}
