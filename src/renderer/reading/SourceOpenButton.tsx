import {useReadingAction} from './useReadingAction';
import './source-open-button.css';

/** A list's open request is not a save, a source verification or an AI action. */
export function SourceOpenButton({identity,scope,onOpen,label,ariaLabel,disabled=false}:{
 identity:string;scope:unknown;onOpen:()=>unknown|Promise<unknown>;
 label:string;ariaLabel?:string;disabled?:boolean;
}){
 const action=useReadingAction(identity,scope);
 return <>
  <button type="button" aria-label={ariaLabel} disabled={disabled||action.busy}
   onClick={()=>void action.run(onOpen,{failure:'原文打开未确认，当前记录与草稿保留。请先检查已打开视图，再重试。'})}>{label}</button>
  {action.message&&<small className="pb-source-open-notice" role="status">{action.message}</small>}
 </>;
}
