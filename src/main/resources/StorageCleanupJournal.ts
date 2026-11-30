import{StorageCleanupJournalSchema}from'../../shared/storage-cleanup-api';import{digest,encode,StoreError}from'../store/storage-io';import{isDeepStrictEqual}from'node:util';
export const STORAGE_CLEANUP_MAX_BYTES=24*1024*1024;
export function validateStorageCleanupJournal(bytes:Buffer){
 if(bytes.length>STORAGE_CLEANUP_MAX_BYTES)throw new StoreError('STORAGE_CLEANUP_JOURNAL_LIMIT');
 const journal=StorageCleanupJournalSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))),ids=new Set<string>();
 for(const record of journal.records){if(ids.has(record.request.requestId)||record.fingerprint!==digest(encode(record.request))||record.files.length!==record.request.plan.files.length||record.files.some((f,i)=>!isDeepStrictEqual({path:f.path,sha256:f.sha256,bytes:f.bytes},record.request.plan.files[i]))||record.status==='completed'&&record.files.some(f=>f.outcome==='pending'))throw new StoreError('STORAGE_CLEANUP_JOURNAL_INVALID');ids.add(record.request.requestId);}
 return journal;
}
