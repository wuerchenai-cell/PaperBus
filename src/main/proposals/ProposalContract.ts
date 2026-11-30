/**
 * 提案契约校验：复用既有 PB-005 实体校验器执行 `src/shared/schemas/proposal.schema.json`。
 *
 * 只做一层包装（$defs + oneOf），不引入第二套规则；未支持的 schema 关键字会在装载时直接报错，
 * 避免“看起来校验了、其实放过了”。
 */
import { entityValidator } from '../store/EntityValidator';

export interface ProposalContract {
  /** 提案文档是否符合既有合同。 */
  validate(value: unknown): boolean;
}

export function proposalContract(document: Record<string, unknown>): ProposalContract {
  if (!document || typeof document !== 'object' || document.type !== 'object') {
    throw new Error('Invalid proposal schema document');
  }
  const wrapped: Record<string, unknown> = {
    $defs: { proposal: document },
    oneOf: [{ $ref: '#/$defs/proposal' }],
  };
  const validate = entityValidator(wrapped);
  return { validate: (value: unknown) => validate(value) };
}
