import type{EvidenceSession}from'../evidence/EvidenceSession';
/** Main-process previews can include excerpts committed after the UI's first load. */
export async function refreshGeneratedMapEvidence(evidence:Pick<EvidenceSession,'flush'|'retry'|'getSnapshot'>){
 await evidence.flush();await evidence.retry();
 if(evidence.getSnapshot().status!=='ready')throw Error('Generated map source refresh unconfirmed');
}
