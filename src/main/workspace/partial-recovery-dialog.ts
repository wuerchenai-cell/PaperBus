import {BrowserWindow} from 'electron';
import type {PartialPreview} from '../exchange/PartialVaultExport';
import {bindRecoveryPicker,recoveryPickerPage,type PickerInput} from './partial-recovery-page';

const names:Record<string,string>={
  paper:'文献',paper_version:'文献版本',asset:'原件',evidence:'摘录',note:'笔记',goal:'研究目标',comparison_matrix:'比较矩阵',dossier:'研究专题',
  claim:'论点',insight:'心得',membership:'专题成员',workspace:'工作区',view:'视图',canvas_node_view:'画布节点',model:'研究模型',implementation:'实现',
  run:'实验运行',deliverable:'交付成果',paper_artifact:'阅读成果',paper_map:'概念图',paper_html:'交互讲解',ai_paper_map:'候选导图',paper_quality:'资料质量',
  symbol:'符号',symbol_mapping:'符号映射',symbol_cognition:'符号复习',digitizer_record:'图表取数',parse_revision:'解析版本',parse_pending_review:'待复核项',
  anchor_repair:'出处修订',tensor_check:'张量核对',reading_package:'阅读包',reading_package_import:'阅读包导入记录',package_paper_map:'包内文献映射',annotation:'批注'
};

export async function choosePartialRecords(preview:PartialPreview):Promise<string[]|'older'|'newer'|null>{
  const historical=preview.pointer==='HEAD.previous'||preview.depth>0;
  const input:PickerInput={
    summary:'修订 '+preview.revision+' · '+preview.items.length+' 项可选择 · '+preview.unreadable.length+' 项无法读取'+(historical?' · 历史修订，之后的修改和删除状态未知':''),
    issues:preview.unreadable,hasOlder:preview.hasParent,hasNewer:preview.depth>0,
    rows:preview.items.map(item=>({title:item.title,deleted:item.deleted,description:(names[item.kind]??item.kind)+' · 修订 '+item.revision+(item.archived?' · 已归档':'')+(item.deleted?' · 已删除':'')+(item.metadataOnly?' · 仅记录 JSON':''),
      checked:!historical&&!item.archived&&!item.deleted&&!item.metadataOnly&&item.kind!=='asset'}))
  };
  // Only display text and row indices enter the page. The main process retains all paths and reading capabilities.
  const win=new BrowserWindow({title:'逐项找回项目资料',width:660,height:570,minWidth:480,minHeight:340,show:false,autoHideMenuBar:true,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  const closed=new Promise<null>(resolve=>win.once('closed',()=>resolve(null)));
  try{
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(recoveryPickerPage));
    if(win.isDestroyed())return null;
    const chosen=win.webContents.executeJavaScript('('+bindRecoveryPicker.toString()+')(document,'+JSON.stringify(input)+')');
    win.show();
    const indices:unknown=await Promise.race([chosen,closed]);
    if(indices==='older'&&preview.hasParent)return 'older';
    if(indices==='newer'&&preview.depth>0)return 'newer';
    if(!Array.isArray(indices)||!indices.length||!indices.every(i=>Number.isSafeInteger(i)&&i>=0&&i<preview.items.length))return null;
    return [...new Set<number>(indices)].map(i=>preview.items[i].id);
  }finally{if(!win.isDestroyed())win.destroy();}
}
