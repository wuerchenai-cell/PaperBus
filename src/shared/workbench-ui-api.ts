import {AnnotationDraftSchema} from './annotation-draft';
import {ReadingDecisionRecordsSchema} from './reading-decision';
import{ReadingCheckpointSchema,ReadingQuestionMarksSchema,ReadingCheckpointsSchema}from'./reading-continuity';
import{CanvasShortcutsSchema}from'./canvas-shortcuts';
import{z}from'zod';import{BrowserBookmarksSchema}from'./browser-bookmarks';import{IdSchema}from'./workspace';import{AgentTaskRequestSchema}from'./agent-guide-api';
import{NoteCreationRecoverySchema}from'./note-creation-recovery';
export const WORKBENCH_UI_FILE='views/workbench-ui.json';
/** Full task inputs and long UTF8 bookmarks must fit the same bounded reader
 * used by persistence, reference inspection and research-package admission. */
export const WORKBENCH_UI_MAX_BYTES=4*1024*1024;
export const AgentFormSchema=z.object({mode:z.enum(['single','comparison']),paper_version_ids:z.array(IdSchema).max(2),question:z.string().max(12000).refine(s=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)),include_originals:z.boolean(),pending_request:AgentTaskRequestSchema.nullable()}).strict();
export const WorkbenchUiSchema=z.object({annotation_draft:AnnotationDraftSchema.nullable().optional(),reading_checkpoints:ReadingCheckpointsSchema.optional(),reading_decisions:ReadingDecisionRecordsSchema.optional(),reading_checkpoint:ReadingCheckpointSchema.nullable().optional(),reading_question_marks:ReadingQuestionMarksSchema.optional(),pending_note_creation:NoteCreationRecoverySchema.nullable().optional(),canvas_shortcuts:CanvasShortcutsSchema.optional(),agent_form:AgentFormSchema,agent_task_history:z.array(AgentTaskRequestSchema).max(16).default([]),browser_bookmarks:BrowserBookmarksSchema.optional(),browser_search_engine:z.enum(['baidu','bing']).optional(),sidebar_visible:z.boolean(),sidebar_width:z.number().finite().min(200).max(520).optional(),browser_view_id:IdSchema.nullable(),last_browser_view_id:IdSchema.nullable().optional()}).strict();
export type WorkbenchUi=z.infer<typeof WorkbenchUiSchema>;
export const freshWorkbenchUi=():WorkbenchUi=>({agent_form:{mode:'single',paper_version_ids:[],question:'请围绕研究问题、关键假设、方法、证据和局限制作可追溯的阅读成果。',include_originals:true,pending_request:null},agent_task_history:[],sidebar_visible:true,browser_view_id:null});
export const WorkbenchUiEnvelopeSchema=z.object({version:z.literal(1),revision:z.number().int().min(1),state:WorkbenchUiSchema,applied:z.array(z.object({key:IdSchema,fingerprint:z.string().regex(/^[a-f0-9]{64}$/),revision:z.number().int().min(1)}).strict()).max(64)}).strict();
export function parseWorkbenchUiEnvelope(bytes:Uint8Array){
 if(bytes.byteLength>WORKBENCH_UI_MAX_BYTES)throw Error('WORKBENCH_UI_SIZE_LIMIT');
 const envelope=WorkbenchUiEnvelopeSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
 if(new Set(envelope.applied.map(r=>r.key)).size!==envelope.applied.length||envelope.applied.some(r=>r.revision>envelope.revision))throw Error('WORKBENCH_UI_INVALID_RECEIPTS');
 return envelope;
}
export type WorkbenchUiLoad={status:'ready';revision:number;state:WorkbenchUi;persisted:boolean}|{status:'read_only';message:string;code?:string};
export type WorkbenchUiSave={status:'saved';revision:number;state:WorkbenchUi;replayed:boolean}|{status:'conflict';message:string;current:WorkbenchUiLoad}|{status:'error'|'read_only';message:string;code?:string};
export interface WorkbenchUiApi{loadWorkbenchUi():Promise<WorkbenchUiLoad>;saveWorkbenchUi(request:{expectedRevision:number;idempotencyKey:string;state:WorkbenchUi}):Promise<WorkbenchUiSave>}
