import{z}from'zod';
const candidateId=z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/);
export const ProposalViewDraftSchema=z.object({version:z.literal(1),task_id:z.string().max(96),selected_candidate_id:candidateId.nullable(),rejections:z.record(candidateId,z.string().max(500)).refine(v=>Object.keys(v).length<=32)}).strict();
export type ProposalViewDraft=z.infer<typeof ProposalViewDraftSchema>;
export function readProposalViewDraft(raw:unknown):{status:'empty'}|{status:'ready';draft:ProposalViewDraft}|{status:'unavailable';raw:unknown}{if(raw==null)return{status:'empty'};const p=ProposalViewDraftSchema.safeParse(raw);return p.success?{status:'ready',draft:p.data}:{status:'unavailable',raw};}
