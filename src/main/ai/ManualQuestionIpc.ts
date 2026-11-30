import{assertLocalCall,type LocalWindow}from'../workspace/RequestGuard';
import{ManualQuestionPrepareSchema,ManualQuestionCopySchema,ManualQuestionRevokeSchema}from'../../shared/manual-question-api';
import type{ManualQuestionCopyService}from'./ManualQuestionCopyService';

type Event={sender:unknown;senderFrame:{url:string}|null};
type Port={handle(channel:string,fn:(event:Event,...args:unknown[])=>unknown):unknown;removeHandler(channel:string):unknown};
type Service=Pick<ManualQuestionCopyService,'prepare'|'copy'|'revoke'|'dispose'>;
/** Fixed routes, trusted local main frame, exact arity and strict payloads. */
export function registerManualQuestionIpc(ipc:Port,window:()=>LocalWindow|null,service:Service):()=>void{
 let disposed=false;
 const routes:[string,(raw:unknown)=>unknown][]=[
  ['workspace:manual-question-prepare',raw=>service.prepare(ManualQuestionPrepareSchema.parse(raw))],
  ['workspace:manual-question-copy',raw=>service.copy(ManualQuestionCopySchema.parse(raw))],
  ['workspace:manual-question-revoke',raw=>{const r=ManualQuestionRevokeSchema.parse(raw);service.revoke(r.previewId);return{status:'revoked',previewId:r.previewId};}],
 ];
 for(const[channel,fn]of routes)ipc.handle(channel,(event,...args)=>{if(disposed)throw Error('Manual question session closed');assertLocalCall(event,window(),args,1);return fn(args[0]);});
 return()=>{if(disposed)return;disposed=true;for(const[channel]of routes)ipc.removeHandler(channel);service.dispose();};
}
