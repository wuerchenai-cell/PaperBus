import {useId} from 'react';
import {Button,Status} from '../ui';
import {useAppearance} from './AppearanceProvider';
import './appearance.css';
export function ReadingPreferences(){
  const id=useId(),{preferences:p,update,persistence,error,saving}=useAppearance();
  return <section className="pb-reading-preferences" aria-label="阅读外观设置">
    <h2>阅读外观</h2><p>调整笔记纸面；PDF 保持原色。</p>
    <label htmlFor={`${id}-document`}>笔记纸面</label><select id={`${id}-document`} value={p.documentTheme} onChange={e=>void update({documentTheme:e.target.value as typeof p.documentTheme})}><option value="follow">跟随工作台</option><option value="light">浅色纸面</option><option value="dark">深色纸面</option></select>
    <label htmlFor={`${id}-font`}>字号 <output>{p.noteFontSize}px</output></label><input id={`${id}-font`} type="range" min={16} max={24} step={1} value={p.noteFontSize} onChange={e=>void update({noteFontSize:Number(e.target.value)})}/>
    <label htmlFor={`${id}-line`}>行距 <output>{p.noteLineHeight}</output></label><input id={`${id}-line`} type="range" min={1.65} max={2} step={0.05} value={p.noteLineHeight} onChange={e=>void update({noteLineHeight:Number(e.target.value)})}/>
    <label htmlFor={`${id}-width`}>行宽 <output>{p.noteMaxWidth}px</output></label><input id={`${id}-width`} type="range" min={680} max={860} step={10} value={p.noteMaxWidth} onChange={e=>void update({noteMaxWidth:Number(e.target.value)})}/>
    {saving?<Status>正在保存设置…</Status>:error?<><Status tone="warning">{error}</Status><Button onClick={()=>{const {version,...patch}=p;void update(patch)}}>重试保存设置</Button></>:<Status tone={persistence==='saved'?'success':'neutral'}>{persistence==='saved'?'设置已保存':'设置仅在本次会话生效'}</Status>}
  </section>;
}
