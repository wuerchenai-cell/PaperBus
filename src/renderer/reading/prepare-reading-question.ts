import type {EvidenceAnchor} from '../../shared/workspace';
import type {QuestionSource} from '../../shared/evidence-question-api';
import type {EvidenceRecord} from '../../shared/evidence-api';
import {buildReadingQuestion,type ReadingQuestionKind} from './reading-question-content';

interface DraftSession{
 canPrepareQuestion():boolean;
 entry(source:QuestionSource):{question:string};
 update(source:QuestionSource,question:string):void;
 requestQuestionFocus(source:QuestionSource):boolean;
}
type Prepared={status:'ready';source:QuestionSource;keptExisting:boolean}|{status:'blocked';sourceSaved:boolean};

/** Keep the production question session as authority. Saving the source and
 * preparing a draft never exports or sends it; existing user questions win. */
export async function prepareReadingQuestionDraft(session:DraftSession,capture:(anchor:EvidenceAnchor)=>Promise<EvidenceRecord>,anchor:EvidenceAnchor,kind:ReadingQuestionKind,phrase:string,concern=''):Promise<Prepared>{
 if(!session.canPrepareQuestion())return{status:'blocked',sourceSaved:false};
 const item=await capture(anchor),source={evidenceId:item.id,expectedEvidenceRevision:item.revision,paperVersionId:item.anchor.paper_version_id,assetSha256:item.anchor.asset_sha256};
 if(!session.canPrepareQuestion())return{status:'blocked',sourceSaved:true};
 const keptExisting=Boolean(session.entry(source).question.trim());
 if(!keptExisting)session.update(source,buildReadingQuestion(kind,phrase,concern));
 if(!session.requestQuestionFocus(source))return{status:'blocked',sourceSaved:true};
 return{status:'ready',source,keptExisting};
}
