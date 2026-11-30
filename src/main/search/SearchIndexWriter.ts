import type { DatabaseSync } from 'node:sqlite';
import type { Snapshot } from '../store/VaultStore';
import { isIndexedNote, noteDocuments, type SearchDoc } from './SearchDocuments';

export function documentWriter(db: DatabaseSync) {
  const insert = db.prepare(`INSERT INTO docs(doc_id,kind,field,title,body,normalized,entity_id,entity_revision,paper_id,paper_version_id,asset_sha256,note_id,parse_id,goal_id,dossier_id,page_index,page_label,rect_json,verification,field_rank,content_hash,meta_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const fts = db.prepare('INSERT INTO docs_fts(rowid,doc_id,normalized) VALUES (?,?,?)');
  return (d: SearchDoc) => {
    const row = insert.run(d.docId,d.kind,d.field,d.title,d.body,d.normalized,d.entityId,d.entityRevision,d.paperId,d.paperVersionId,
      d.assetSha256,d.noteId,d.parseId,d.goalId,d.dossierId,d.pageIndex,d.pageLabel,d.rectJson,d.verification,d.fieldRank,d.contentHash,d.metaJson);
    fts.run(row.lastInsertRowid,d.docId,d.normalized);
  };
}

export function visibleNoteHashes(snapshot: Snapshot): Map<string,string> {
  const result = new Map<string,string>();
  for (const entity of Object.values(snapshot.entities)) {
    if (isIndexedNote(entity,snapshot.entities)) result.set(entity.id,snapshot.objects[entity.id].sha256);
  }
  return result;
}

// The surrounding write transaction owns both the regular and full-text rows.
export function updateNoteRows(db: DatabaseSync, snapshot: Snapshot, legacy?: ReadonlyMap<string,string>): number {
  const remaining = visibleNoteHashes(snapshot);
  const indexed = db.prepare("SELECT entity_id, meta_json FROM docs WHERE kind='note' AND field='note_title'").all();
  const removeFts = db.prepare('DELETE FROM docs_fts WHERE rowid IN (SELECT rowid FROM docs WHERE doc_id IN (?,?))');
  const removeDocs = db.prepare('DELETE FROM docs WHERE doc_id IN (?,?)');
  const stamp = db.prepare('UPDATE docs SET meta_json=? WHERE doc_id=?');
  const insert = documentWriter(db);
  let difference = 0;
  for (const row of indexed) {
    const id = String(row.entity_id);
    const stored = JSON.parse(String(row.meta_json)).note_sha256;
    const next = remaining.get(id);
    const title = 'note:'+id+':title';
    if (next && next === (stored ?? legacy?.get(id))) {
      // Older indexes stored the same content without its canonical object hash.
      if (!stored) stamp.run(JSON.stringify({note_sha256:next}),title);
      remaining.delete(id);
      continue;
    }
    const body = 'note:'+id+':body';
    removeFts.run(title,body);
    difference -= Number(removeDocs.run(title,body).changes);
  }
  for (const [id,sha] of remaining) {
    for (const doc of noteDocuments(snapshot.entities[id],sha)) {insert(doc);difference++;}
  }
  return difference;
}
