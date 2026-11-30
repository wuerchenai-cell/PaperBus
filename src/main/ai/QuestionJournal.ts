import{QuestionJournalSchema}from'../../shared/evidence-question-api';import{digest,encode,StoreError}from'../store/storage-io';
export const QUESTION_JOURNAL='ai/evidence-question-tasks.json',QUESTION_JOURNAL_MAX_BYTES=8*1024*1024;
export function parseQuestionJournal(text:string){if(Buffer.byteLength(text)>QUESTION_JOURNAL_MAX_BYTES)throw new StoreError('EQ_JOURNAL_LIMIT');const j=QuestionJournalSchema.parse(JSON.parse(text));for(const row of j.requests)if(digest(encode(row.task))!==row.task_sha256)throw new StoreError('EQ_JOURNAL_HASH');return j;}
