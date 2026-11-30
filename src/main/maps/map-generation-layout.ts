import{digest}from'../store/storage-io';import type{MapGraph}from'../../shared/map-artifact-api';
/** Deterministic placement only: no model inference, copied quote, or automatic edge. */
export function generatedEvidenceGraph(requestId:string,evidenceIds:readonly string[]):MapGraph{return{version:1,nodes:evidenceIds.map((id,i)=>({id:'gcard_'+digest(requestId+':'+i+':'+id).slice(0,32),evidence_id:id,x:24+(i%3)*360,y:24+Math.floor(i/3)*240,width:320,height:200})),edges:[]};}
