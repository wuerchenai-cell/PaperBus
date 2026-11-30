import{z}from'zod';import{ExperimentTaskInputSchema}from'./experiment-api';
export const ExperimentFormValuesSchema=z.object({title:z.string().max(300),question:z.string().max(4000),algorithmName:z.string().max(120),algorithmDescription:z.string().max(4000),conditions:z.string().max(4000),baselines:z.string().max(50000),variants:z.string().max(100000),criteria:z.string().max(75000),unknowns:z.string().max(50000),paths:z.string().max(20000),paperId:z.string().max(96),evidence:z.string().max(500000),rejectReason:z.string().max(4000)}).strict();
export type ExperimentFormValues=z.infer<typeof ExperimentFormValuesSchema>;
export const emptyExperimentForm=():ExperimentFormValues=>({title:'',question:'',algorithmName:'',algorithmDescription:'',conditions:'',baselines:'baseline_main|基线方法|论文原始设置',variants:'variant_a|改进变体|替换代价函数|指标应改善',criteria:'crit_1|PSNR|higher_better|30|',unknowns:'',paths:'',paperId:'',evidence:'',rejectReason:''});
/** Authorization is deliberately not a recoverable form field. No automatic send or execution. */
export const ExperimentFormDraftSchema=z.object({version:z.literal(1),values:ExperimentFormValuesSchema,pending:ExperimentTaskInputSchema.nullable()}).strict();
export type ExperimentFormDraft=z.infer<typeof ExperimentFormDraftSchema>;
export function readExperimentFormDraft(raw:unknown){if(raw===null||raw===undefined)return{status:'empty'as const};const value=ExperimentFormDraftSchema.safeParse(raw);return value.success?{status:'ready'as const,draft:value.data}:{status:'unavailable'as const};}
