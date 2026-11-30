import type {ToolViewInstance} from '../../shared/workspace';
import {PdfLocalStateSchema} from '../../shared/workspace';
import type {PaperAsset} from '../../shared/workspace-api';
import {ReadingCheckpointSchema,ReadingQuestionMarksSchema,checkpointsWith,readingQuestionKey,type ReadingCheckpoint,type ReadingQuestionDisposition} from '../../shared/reading-continuity';
import type {QuestionSource} from '../../shared/evidence-question-api';
import type {WorkbenchUiSession} from '../workbench/WorkbenchUiSession';

export function checkpointFromView(view:ToolViewInstance|undefined,paper:PaperAsset|undefined,goal:ReadingCheckpoint['goal'],at=new Date().toISOString()):ReadingCheckpoint|null{
 if(!view||!paper||view.tool_type!=='pdf'||!view.resource_refs.some(r=>r.entity_type==='paper_version'&&r.entity_id===paper.paperVersionId&&r.asset_sha256===paper.sha256))return null;
 const parsed=PdfLocalStateSchema.safeParse(view.local_state);
 if(!parsed.success||parsed.data.mode!=='original'||!Number.isInteger(paper.pageCount)||paper.pageCount<1||parsed.data.page_index>=paper.pageCount)return null;
 const local=parsed.data;
 return ReadingCheckpointSchema.parse({version:1,paperVersionId:paper.paperVersionId,assetSha256:paper.sha256,viewId:view.view_id,pageIndex:local.page_index,pdfScale:local.pdf_scale,pageOffset:local.pdf_page_offset??0,layout:local.pdf_layout_mode??(local.pdf_spread==='facing'?'spread':'single'),fitMode:local.pdf_fit_mode??'manual',coverSeparate:local.pdf_cover_separate??false,scrollLeft:local.scroll_left,goal,at});
}
const positionKey=(p:ReadingCheckpoint|null|undefined)=>p?JSON.stringify({...p,at:''}):'';
type State={pending:boolean;message:string};
/** Coalesces scrolling into the existing UI writer. No completed cache, second
 * note authority, automatic navigation, question execution or background API. */
export class ReadingContinuitySession{
 private pending:{checkpoint:ReadingCheckpoint;scope:string}|null=null;
 private captured=new Map<string,ReadingCheckpoint>();
 private timer:ReturnType<typeof setTimeout>|null=null;
 private running:Promise<boolean>|null=null;
 private blocked=false;
 private ownerScope:string|null=null;
 private state:State={pending:false,message:''};
 private listeners=new Set<()=>void>();
 constructor(private ui:WorkbenchUiSession,private scope:()=>string|null,private delay=800){}
 getSnapshot=()=>this.state;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>this.listeners.delete(listener);};
 private publish(message=this.state.message){this.state={pending:!!this.pending,message};for(const f of this.listeners)f();}
 capture(checkpoint:ReadingCheckpoint|null){
  if(!checkpoint)return;
  if(this.ui.get().status==='read_only'&&!this.pending){this.publish('阅读现场只读，可继续阅读；本次位置不会覆盖原恢复文件。');return;}
  const scope=this.scope();if(!scope)return;if(this.ownerScope!==null&&this.ownerScope!==scope){this.blocked=true;this.publish('项目身份已改变，保留原阅读请求，未继续写入。');return;}this.ownerScope=scope;
  const captured=ReadingCheckpointSchema.parse(structuredClone(checkpoint));
  if(positionKey(captured)===positionKey(this.pending?.checkpoint??this.ui.get().state.reading_checkpoint))return;
  this.captured.set(JSON.stringify([captured.paperVersionId,captured.assetSha256]),captured);
  this.pending={checkpoint:captured,scope};this.publish('阅读位置待保存。');
  if(this.timer)clearTimeout(this.timer);
  if(!this.blocked)this.timer=setTimeout(()=>{this.timer=null;void this.flush();},this.delay);
 }
 flush(retry=false):Promise<boolean>{
  if(this.running)return this.running;
  this.running=this.drain(retry).finally(()=>{this.running=null;});return this.running;
 }
 private async drain(retry:boolean){
  if(this.timer){clearTimeout(this.timer);this.timer=null;}
  await this.ui.start();
  if(this.ui.get().status==='read_only'&&!this.pending)return true;
  if(this.blocked&&!retry)return false;
  if(retry&&!await this.ui.retry())return false;
  while(this.pending){
   const original=this.pending;
   const captured=[...this.captured.entries()];
   if(!original.scope||this.scope()!==original.scope){this.blocked=true;this.publish('项目已切换，原阅读位置未写入其他项目。');return false;}
   let checkpoints;
   try{
    checkpoints=this.ui.get().state.reading_checkpoints;
    for(const[,point]of captured)checkpoints=checkpointsWith(checkpoints,this.ui.get().state.reading_checkpoint,point);
   }
   catch{this.blocked=true;this.publish('续读记录达到可保存范围，请保留当前窗口并导出项目。');return false;}
   if(!this.ui.update({reading_checkpoint:original.checkpoint,reading_checkpoints:checkpoints})||!await this.ui.flush()){
    this.blocked=true;this.publish('阅读位置保存尚未确认；原位置与本地请求保留，请重试保存。');return false;
   }
   if(this.scope()!==original.scope){this.blocked=true;this.publish('原项目位置已处理，未向新项目继续写入。');return false;}
   for(const[key,point]of captured)if(this.captured.get(key)===point)this.captured.delete(key);
   if(this.pending===original)this.pending=null;
  }
  this.blocked=false;this.publish('阅读位置已保存。');return true;
 }
 async mark(source:QuestionSource,disposition:ReadingQuestionDisposition){
  const scope=this.scope();if(!scope||this.ownerScope!==null&&this.ownerScope!==scope||!await this.flush()||this.scope()!==scope)return false;this.ownerScope=scope;
  const rows=ReadingQuestionMarksSchema.parse([...(this.ui.get().state.reading_question_marks??[]).filter(r=>readingQuestionKey(r.source)!==readingQuestionKey(source)),{source,disposition,at:new Date().toISOString()}]);
  if(!this.ui.update({reading_question_marks:rows}))return false;
  const ok=await this.ui.flush();if(!ok)this.publish('阅读自评标记尚未确认保存，原问题与回答保持。');return ok&&this.scope()===scope;
 }
 dispose(){if(this.timer)clearTimeout(this.timer);this.timer=null;}
}
