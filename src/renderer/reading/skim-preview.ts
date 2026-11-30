import type {AstNode} from '../../domain/notes/NoteService';
import type {ResourceLibrarySnapshot} from '../../shared/resource-library-api';
import type {ResourceOpenRequest} from '../../shared/reading-package-api';
import type {NoteRecord,PaperAsset} from '../../shared/workspace-api';

const EXCERPT_LENGTH = 900;
const EXCERPT_BLOCKS = 3;

function excerptText(node:AstNode,limit:number):string {
  if (limit <= 0 || node.attributes?.source_kind === 'ai_candidate') return '';
  if (node.node_type === 'text') return (node.text ?? '').slice(0,limit);
  if (node.node_type === 'formula') return (node.text ?? '').slice(0,limit);
  if (node.node_type === 'image' || node.node_type === 'evidence_ref' || node.node_type === 'code_block') return '';
  let text = '';
  for (const child of node.children ?? []) {
    text += excerptText(child,limit-text.length);
    if (text.length >= limit) break;
  }
  return text;
}

export function skimPreview(snapshot:ResourceLibrarySnapshot,paper:PaperAsset,request:ResourceOpenRequest,notes:readonly NoteRecord[]) {
  if (request.paperVersionId !== paper.paperVersionId || request.resource.entity_type !== 'paper_artifact') return null;
  const resource = snapshot.resources.find(item => item.entity_id === request.resource.entity_id && item.entity_type === 'paper_artifact' &&
    item.revision === request.resource.revision && item.asset_sha256 === paper.sha256 && item.paper_version_ids.includes(paper.paperVersionId));
  if (!resource?.note_id) return null;
  const note = notes.find(item => item.id === resource.note_id && item.lifecycle === 'active' &&
    item.note_scope === 'paper' && item.paper_version_id === paper.paperVersionId);
  if (!note || note.body.ast_format !== 'paperbus_ast_v1') return null;
  const blocks:{kind:'heading'|'paragraph';text:string}[] = [];
  let remaining = EXCERPT_LENGTH;
  for (const node of (note.body.root as unknown as AstNode).children ?? []) {
    if (node.node_type !== 'heading' && node.node_type !== 'paragraph') continue;
    const text = excerptText(node,remaining+1).trim();
    if (!text) continue;
    blocks.push({kind:node.node_type,text:text.length > remaining ? text.slice(0,remaining)+'…' : text});
    remaining -= text.length;
    if (remaining <= 0 || blocks.length === EXCERPT_BLOCKS) break;
  }
  if (!blocks.some(block => block.kind === 'paragraph')) return null;
  return {blocks,revision:note.revision,unreviewed:resource.external_unreviewed || !!note.ai_provenance || !!note.package_import};
}
