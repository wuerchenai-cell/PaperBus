/** 轨道 Z：公式张量 Shape 推导与数值参考引擎（无外部依赖、纯确定性执行）。
 * 严禁使用 eval / new Function 执行外部输入；
 * 支持矩阵乘法、逐元素广播运算、指定轴求和三种核心模板；
 * 提供维度严格解析、可解释错误诊断、真实多维数值探针与反例生成。
 * 修复重点：数值参考探针严格绑定用户实际输入的维度与参数，杜绝固定假算。 */

export type TemplateKind = 'matmul' | 'elementwise_broadcast' | 'reduction_sum';

export interface ShapeParseResult {
  valid: boolean;
  shape: string[]; // 维度数组，如 ['B', 'M', 'K'] 或 ['3', '4'] 或 [] (标量)
  isScalar: boolean;
  rank: number;
  isConcrete: boolean; // 是否所有维度均为具体正整数
  numericShape?: number[]; // 若 isConcrete 为 true，则包含对应的数值维度
  error?: string;
}

export interface TensorDerivationResult {
  success: boolean;
  templateKind: TemplateKind;
  outputShape?: string[];
  outputShapeStr?: string;
  isConcrete: boolean;
  numericOutputShape?: number[];
  candidateCodePyTorch?: string;
  candidateCodeNumPy?: string;
  error?: string;
  errorCode?: string;
  explanation: string;
}

export interface NumericalProbeResult {
  success: boolean;
  evaluated: boolean; // 是否实际执行了数值计算（纯符号输入不静默赋值执行）
  actualOutputShape?: number[];
  sampleOutputPreview?: number[]; // 前几个数值输出预览
  budgetExceeded?: boolean;
  sampleShapeA?: number[];
  sampleShapeB?: number[];
  sampleInputA?: any;
  sampleInputB?: any;
  referenceOutput?: any;
  hasNonFinite: boolean; // 是否包含 NaN 或 Infinity
  hasCounterExample: boolean;
  counterExampleReport?: string;
  deterministicSeed?: number;
  explanation: string;
  error?: string;
  errorCode?: string;
}

/** 探针安全预算上限：单个张量最大元素数量 */
export const MAX_TENSOR_ELEMENTS = 10000;
/** 探针安全预算上限：张量最大阶数 (Rank) */
export const MAX_TENSOR_RANK = 6;

/**
 * 严格解析 Shape 字符串。
 * 支持 "(B, M, K)", "[3, 4]", "3, 4", "()", "scalar" 等。
 * 杜绝非法字符与潜在注入。
 */
export function parseShapeString(raw: string): ShapeParseResult {
  if (raw === undefined || raw === null || typeof raw !== 'string') {
    return { valid: false, shape: [], isScalar: false, rank: 0, isConcrete: false, error: '输入不能为空' };
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '()' || trimmed === '[]' || trimmed.toLowerCase() === 'scalar') {
    return { valid: true, shape: [], isScalar: true, rank: 0, isConcrete: true, numericShape: [] };
  }

  // 去除首尾的括号/方括号
  let inner = trimmed;
  if ((inner.startsWith('(') && inner.endsWith(')')) || (inner.startsWith('[') && inner.endsWith(']'))) {
    inner = inner.slice(1, -1).trim();
  }
  if (inner === '') {
    return { valid: true, shape: [], isScalar: true, rank: 0, isConcrete: true, numericShape: [] };
  }

  const parts = inner.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) {
    return { valid: true, shape: [], isScalar: true, rank: 0, isConcrete: true, numericShape: [] };
  }

  const validTokenRegex = /^[A-Za-z_][A-Za-z0-9_]*$|^[1-9][0-9]*$/;
  let allNumeric = true;
  const numericDims: number[] = [];

  for (let i = 0; i < parts.length; i++) {
    const token = parts[i];
    if (!validTokenRegex.test(token)) {
      return {
        valid: false,
        shape: [],
        isScalar: false,
        rank: 0,
        isConcrete: false,
        error: `非法维度标记 "${token}"：必须为正整数或有效符号标识符（如 B, M, 128）`
      };
    }
    const n = Number(token);
    if (Number.isInteger(n) && n > 0 && String(n) === token) {
      numericDims.push(n);
    } else {
      allNumeric = false;
    }
  }

  return {
    valid: true,
    shape: parts,
    isScalar: false,
    rank: parts.length,
    isConcrete: allNumeric,
    numericShape: allNumeric ? numericDims : undefined
  };
}

export function formatShape(shape: string[]): string {
  if (shape.length === 0) return '()';
  if (shape.length === 1) return `(${shape[0]},)`;
  return `(${shape.join(', ')})`;
}

/**
 * 判断两个维度标记是否兼容。
 */
function areDimsCompatible(dim1: string, dim2: string): boolean {
  if (dim1 === dim2) return true;
  const n1 = Number(dim1);
  const n2 = Number(dim2);
  if (!Number.isNaN(n1) && !Number.isNaN(n2)) {
    return n1 === n2;
  }
  return false;
}

/**
 * 广播两个 Shape 列表（例如前导批次维度或逐元素运算维度）。
 */
function broadcastShapes(
  shapeA: string[],
  shapeB: string[]
): { success: boolean; result?: string[]; error?: string } {
  const rankA = shapeA.length;
  const rankB = shapeB.length;
  const maxRank = Math.max(rankA, rankB);
  const out: string[] = new Array(maxRank);

  for (let i = 0; i < maxRank; i++) {
    const dimA = i < rankA ? shapeA[rankA - 1 - i] : '1';
    const dimB = i < rankB ? shapeB[rankB - 1 - i] : '1';

    if (dimA === dimB) {
      out[maxRank - 1 - i] = dimA;
    } else if (dimA === '1') {
      out[maxRank - 1 - i] = dimB;
    } else if (dimB === '1') {
      out[maxRank - 1 - i] = dimA;
    } else {
      const nA = Number(dimA);
      const nB = Number(dimB);
      if (!Number.isNaN(nA) && !Number.isNaN(nB)) {
        if (nA === nB) {
          out[maxRank - 1 - i] = dimA;
        } else {
          return {
            success: false,
            error: `倒数第 ${i + 1} 维广播冲突：${dimA} 与 ${dimB} 不兼容`
          };
        }
      } else {
        return {
          success: false,
          error: `符号维度广播冲突：${dimA} 与 ${dimB} 不等价`
        };
      }
    }
  }

  return { success: true, result: out };
}

/**
 * 模板 1: 矩阵乘法推导 (..., M, K) @ (..., K, N) -> (..., M, N)
 */
export function deriveMatMul(shapeStrA: string, shapeStrB: string): TensorDerivationResult {
  const parseA = parseShapeString(shapeStrA);
  if (!parseA.valid) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `张量 A 形状非法: ${parseA.error}`,
      errorCode: 'INVALID_SHAPE_A',
      explanation: '张量 A 维度解析失败'
    };
  }
  const parseB = parseShapeString(shapeStrB);
  if (!parseB.valid) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `张量 B 形状非法: ${parseB.error}`,
      errorCode: 'INVALID_SHAPE_B',
      explanation: '张量 B 维度解析失败'
    };
  }

  if (parseA.rank < 2) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `矩阵乘法要求张量 A 的秩至少为 2，当前为 ${parseA.rank}`,
      errorCode: 'MATMUL_RANK_TOO_LOW',
      explanation: '张量 A 必须至少为二维矩阵'
    };
  }
  if (parseB.rank < 2) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `矩阵乘法要求张量 B 的秩至少为 2，当前为 ${parseB.rank}`,
      errorCode: 'MATMUL_RANK_TOO_LOW',
      explanation: '张量 B 必须至少为二维矩阵'
    };
  }

  const kA = parseA.shape[parseA.rank - 1];
  const kB = parseB.shape[parseB.rank - 2];
  if (!areDimsCompatible(kA, kB)) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `矩阵乘法内维不匹配：A 的最后一维 (${kA}) 与 B 的倒数第二维 (${kB}) 不相等`,
      errorCode: 'MATMUL_INNER_DIM_MISMATCH',
      explanation: `内维收缩冲突：A 的尾维为 ${kA}，但 B 的前行维为 ${kB}`
    };
  }

  const batchA = parseA.shape.slice(0, parseA.rank - 2);
  const batchB = parseB.shape.slice(0, parseB.rank - 2);
  const bcast = broadcastShapes(batchA, batchB);
  if (!bcast.success) {
    return {
      success: false,
      templateKind: 'matmul',
      isConcrete: false,
      error: `批次维度广播失败: ${bcast.error}`,
      errorCode: 'MATMUL_BATCH_BROADCAST_FAILED',
      explanation: `前导批次无法广播：${bcast.error}`
    };
  }

  const M = parseA.shape[parseA.rank - 2];
  const N = parseB.shape[parseB.rank - 1];
  const outShape = [...(bcast.result || []), M, N];
  const outShapeStr = formatShape(outShape);

  const isConcrete = parseA.isConcrete && parseB.isConcrete;
  const numericOutputShape = isConcrete
    ? outShape.map((d) => Number(d))
    : undefined;

  const codePyTorch = [
    `# Candidate Code (PyTorch) - Template Matmul`,
    `# A: ${formatShape(parseA.shape)}, B: ${formatShape(parseB.shape)} -> C: ${outShapeStr}`,
    `C = torch.matmul(A, B)`
  ].join('\n');

  const codeNumPy = [
    `# Candidate Code (NumPy) - Template Matmul`,
    `# A: ${formatShape(parseA.shape)}, B: ${formatShape(parseB.shape)} -> C: ${outShapeStr}`,
    `C = np.matmul(A, B)`
  ].join('\n');

  return {
    success: true,
    templateKind: 'matmul',
    outputShape: outShape,
    outputShapeStr: outShapeStr,
    isConcrete,
    numericOutputShape,
    candidateCodePyTorch: codePyTorch,
    candidateCodeNumPy: codeNumPy,
    explanation: `有效矩阵乘法：内维对齐 (${kA})，前导批次对齐 (${formatShape(bcast.result || [])})，输出尺寸 ${outShapeStr}`
  };
}

/**
 * 模板 2: 逐元素广播运算
 */
export function deriveElementwiseBroadcast(
  shapeStrA: string,
  shapeStrB: string,
  operator: '+' | '-' | '*' | '/' = '+'
): TensorDerivationResult {
  const parseA = parseShapeString(shapeStrA);
  if (!parseA.valid) {
    return {
      success: false,
      templateKind: 'elementwise_broadcast',
      isConcrete: false,
      error: `张量 A 形状非法: ${parseA.error}`,
      errorCode: 'INVALID_SHAPE_A',
      explanation: '张量 A 维度解析失败'
    };
  }
  const parseB = parseShapeString(shapeStrB);
  if (!parseB.valid) {
    return {
      success: false,
      templateKind: 'elementwise_broadcast',
      isConcrete: false,
      error: `张量 B 形状非法: ${parseB.error}`,
      errorCode: 'INVALID_SHAPE_B',
      explanation: '张量 B 维度解析失败'
    };
  }

  const bcast = broadcastShapes(parseA.shape, parseB.shape);
  if (!bcast.success) {
    return {
      success: false,
      templateKind: 'elementwise_broadcast',
      isConcrete: false,
      error: `广播不兼容: ${bcast.error}`,
      errorCode: 'BROADCAST_SHAPE_INCOMPATIBLE',
      explanation: `逐元素广播冲突：${bcast.error}`
    };
  }

  const outShape = bcast.result || [];
  const outShapeStr = formatShape(outShape);

  const isConcrete = parseA.isConcrete && parseB.isConcrete;
  const numericOutputShape = isConcrete
    ? outShape.map((d) => Number(d))
    : undefined;

  const codePyTorch = [
    `# Candidate Code (PyTorch) - Template Elementwise Broadcast`,
    `# A: ${formatShape(parseA.shape)} ${operator} B: ${formatShape(parseB.shape)} -> C: ${outShapeStr}`,
    `C = A ${operator} B`
  ].join('\n');

  const codeNumPy = [
    `# Candidate Code (NumPy) - Template Elementwise Broadcast`,
    `# A: ${formatShape(parseA.shape)} ${operator} B: ${formatShape(parseB.shape)} -> C: ${outShapeStr}`,
    `C = A ${operator} B`
  ].join('\n');

  return {
    success: true,
    templateKind: 'elementwise_broadcast',
    outputShape: outShape,
    outputShapeStr: outShapeStr,
    isConcrete,
    numericOutputShape,
    candidateCodePyTorch: codePyTorch,
    candidateCodeNumPy: codeNumPy,
    explanation: `有效广播运算 (${operator})：输出形状 ${outShapeStr}`
  };
}

/**
 * 模板 3: 指定轴规约求和 (Reduction Sum)
 */
export function deriveReductionSum(
  shapeStrA: string,
  axes: number[],
  keepdims: boolean = false
): TensorDerivationResult {
  const parseA = parseShapeString(shapeStrA);
  if (!parseA.valid) {
    return {
      success: false,
      templateKind: 'reduction_sum',
      isConcrete: false,
      error: `张量 A 形状非法: ${parseA.error}`,
      errorCode: 'INVALID_SHAPE_A',
      explanation: '张量 A 维度解析失败'
    };
  }

  const rank = parseA.rank;
  if (rank === 0) {
    return {
      success: true,
      templateKind: 'reduction_sum',
      outputShape: [],
      outputShapeStr: '()',
      isConcrete: true,
      numericOutputShape: [],
      candidateCodePyTorch: '# A 为标量，求和保持自身\nC = A',
      candidateCodeNumPy: '# A 为标量，求和保持自身\nC = A',
      explanation: '标量求和规约保持标量 ()'
    };
  }

  const normalizedAxes = new Set<number>();
  for (const axis of axes) {
    let norm = axis;
    if (norm < 0) norm += rank;
    if (norm < 0 || norm >= rank) {
      return {
        success: false,
        templateKind: 'reduction_sum',
        isConcrete: false,
        error: `指定规约轴 ${axis} 超出张量有效范围 [-${rank}, ${rank - 1}]`,
        errorCode: 'AXIS_OUT_OF_BOUNDS',
        explanation: `轴越界：张量秩为 ${rank}`
      };
    }
    if (normalizedAxes.has(norm)) {
      return {
        success: false,
        templateKind: 'reduction_sum',
        isConcrete: false,
        error: `指定规约轴包含重复轴索引: ${axis}`,
        errorCode: 'DUPLICATE_AXES',
        explanation: '规约轴不可重复指定'
      };
    }
    normalizedAxes.add(norm);
  }

  const outShape: string[] = [];
  for (let i = 0; i < rank; i++) {
    if (normalizedAxes.has(i)) {
      if (keepdims) outShape.push('1');
    } else {
      outShape.push(parseA.shape[i]);
    }
  }

  const outShapeStr = formatShape(outShape);
  const isConcrete = parseA.isConcrete;
  const numericOutputShape = isConcrete
    ? outShape.map((d) => Number(d))
    : undefined;

  const sortedAxes = Array.from(normalizedAxes).sort((a, b) => a - b);
  const axesStrPy = sortedAxes.length === 1 ? String(sortedAxes[0]) : `(${sortedAxes.join(', ')})`;

  const codePyTorch = [
    `# Candidate Code (PyTorch) - Template Reduction Sum`,
    `# A: ${formatShape(parseA.shape)} -> out: ${outShapeStr}`,
    `out = torch.sum(A, dim=${axesStrPy}, keepdim=${keepdims ? 'True' : 'False'})`
  ].join('\n');

  const codeNumPy = [
    `# Candidate Code (NumPy) - Template Reduction Sum`,
    `# A: ${formatShape(parseA.shape)} -> out: ${outShapeStr}`,
    `out = np.sum(A, axis=${axesStrPy}, keepdims=${keepdims ? 'True' : 'False'})`
  ].join('\n');

  return {
    success: true,
    templateKind: 'reduction_sum',
    outputShape: outShape,
    outputShapeStr: outShapeStr,
    isConcrete,
    numericOutputShape,
    candidateCodePyTorch: codePyTorch,
    candidateCodeNumPy: codeNumPy,
    explanation: `有效轴规约求和：沿轴 ${Array.from(normalizedAxes).join(', ')} 规约，输出 ${outShapeStr}`
  };
}

/**
 * 计算张量维度的元素总数，并进行安全预算校验
 */
export function checkTensorBudget(
  shape: number[],
  name: string = '张量'
): { ok: boolean; count: number; error?: string } {
  if (shape.length > MAX_TENSOR_RANK) {
    return {
      ok: false,
      count: 0,
      error: `${name}的阶数 (Rank=${shape.length}) 超出探针安全上限 (限制 <= ${MAX_TENSOR_RANK})`
    };
  }
  let count = 1;
  for (const d of shape) {
    if (!Number.isInteger(d) || d <= 0) {
      return { ok: false, count: 0, error: `${name}包含非法维度尺寸: ${d}` };
    }
    count *= d;
    if (count > MAX_TENSOR_ELEMENTS) {
      return {
        ok: false,
        count,
        error: `${name}元素总数 (${count}) 超出探针安全上限 (限制 <= ${MAX_TENSOR_ELEMENTS} 元素)`
      };
    }
  }
  return { ok: true, count };
}

/**
 * 依据真实形状和确定性种子生成多维嵌套数组样本数据
 */
export function generateDeterministicTensor(shape: number[], seed: number = 42): any {
  if (shape.length === 0) {
    return Math.round(((seed % 19) * 0.5 + 1) * 100) / 100;
  }

  function buildLevel(dimIndex: number, coordPrefix: number[]): any {
    const dimSize = shape[dimIndex];
    const isLeaf = dimIndex === shape.length - 1;
    const arr = new Array(dimSize);

    for (let i = 0; i < dimSize; i++) {
      const currentCoord = [...coordPrefix, i];
      if (isLeaf) {
        // 确定性公式：基于坐标与 seed 产生具有区分度的小数值
        let hash = seed;
        for (let k = 0; k < currentCoord.length; k++) {
          hash = (hash * 31 + (currentCoord[k] + 1) * 17) % 1009;
        }
        const val = ((hash % 41) - 20) * 0.25;
        arr[i] = Math.round(val * 100) / 100;
      } else {
        arr[i] = buildLevel(dimIndex + 1, currentCoord);
      }
    }
    return arr;
  }

  return buildLevel(0, []);
}

/**
 * 递归检查嵌套数组是否包含 NaN 或 Infinity
 */
export function containsNonFinite(val: any): boolean {
  if (typeof val === 'number') {
    return !Number.isFinite(val);
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      if (containsNonFinite(item)) return true;
    }
  }
  return false;
}

/**
 * 提取张量前几个标量作为预览样本
 */
export function extractSamplePreview(val: any, limit = 5): number[] {
  const result: number[] = [];
  function walk(x: any) {
    if (result.length >= limit) return;
    if (typeof x === 'number') {
      result.push(Math.round(x * 1000) / 1000);
    } else if (Array.isArray(x)) {
      for (const item of x) {
        walk(item);
        if (result.length >= limit) break;
      }
    }
  }
  walk(val);
  return result;
}

/**
 * 执行多维矩阵乘法运算：支持前导批次广播
 */
function computeMatMul(tensorA: any, shapeA: number[], tensorB: any, shapeB: number[]): any {
  const rankA = shapeA.length;
  const rankB = shapeB.length;
  const MA = shapeA[rankA - 2];
  const KA = shapeA[rankA - 1];
  const KB = shapeB[rankB - 2];
  const NB = shapeB[rankB - 1];

  const batchA = shapeA.slice(0, rankA - 2);
  const batchB = shapeB.slice(0, rankB - 2);

  // 计算广播后批次形状
  const maxBatchRank = Math.max(batchA.length, batchB.length);
  const outBatchShape: number[] = new Array(maxBatchRank);
  for (let i = 0; i < maxBatchRank; i++) {
    const bA = i < batchA.length ? batchA[batchA.length - 1 - i] : 1;
    const bB = i < batchB.length ? batchB[batchB.length - 1 - i] : 1;
    outBatchShape[maxBatchRank - 1 - i] = Math.max(bA, bB);
  }

  // 辅助函数：根据批次坐标在原始张量中寻址（若该维度为1则取0）
  function getSubMatrix(tensor: any, origBatchShape: number[], batchCoord: number[]): any {
    let curr = tensor;
    const offset = batchCoord.length - origBatchShape.length;
    for (let i = 0; i < origBatchShape.length; i++) {
      const idx = origBatchShape[i] === 1 ? 0 : batchCoord[offset + i];
      curr = curr[idx];
    }
    return curr;
  }

  function multiply2D(matA: number[][], matB: number[][]): number[][] {
    const res: number[][] = [];
    for (let r = 0; r < MA; r++) {
      const row: number[] = [];
      for (let c = 0; c < NB; c++) {
        let sum = 0;
        for (let k = 0; k < KA; k++) {
          sum += matA[r][k] * matB[k][c];
        }
        row.push(Math.round(sum * 10000) / 10000);
      }
      res.push(row);
    }
    return res;
  }

  function buildOutput(batchIdx: number, coord: number[]): any {
    if (batchIdx === outBatchShape.length) {
      const subA = getSubMatrix(tensorA, batchA, coord);
      const subB = getSubMatrix(tensorB, batchB, coord);
      return multiply2D(subA, subB);
    }
    const dimSize = outBatchShape[batchIdx];
    const arr = new Array(dimSize);
    for (let i = 0; i < dimSize; i++) {
      arr[i] = buildOutput(batchIdx + 1, [...coord, i]);
    }
    return arr;
  }

  if (outBatchShape.length === 0) {
    return multiply2D(tensorA, tensorB);
  }
  return buildOutput(0, []);
}

/**
 * 执行逐元素广播运算
 */
function computeBroadcast(
  tensorA: any,
  shapeA: number[],
  tensorB: any,
  shapeB: number[],
  outShape: number[],
  op: '+' | '-' | '*' | '/'
): any {
  function getVal(tensor: any, shape: number[], outCoord: number[]): number {
    let curr = tensor;
    const offset = outCoord.length - shape.length;
    for (let i = 0; i < shape.length; i++) {
      const idx = shape[i] === 1 ? 0 : outCoord[offset + i];
      curr = curr[idx];
    }
    return typeof curr === 'number' ? curr : Number(curr);
  }

  function applyOp(a: number, b: number): number {
    if (op === '+') return a + b;
    if (op === '-') return a - b;
    if (op === '*') return a * b;
    if (op === '/') {
      if (b === 0) return a === 0 ? NaN : a > 0 ? Infinity : -Infinity;
      return a / b;
    }
    return a + b;
  }

  function build(idx: number, coord: number[]): any {
    if (idx === outShape.length) {
      const va = getVal(tensorA, shapeA, coord);
      const vb = getVal(tensorB, shapeB, coord);
      const res = applyOp(va, vb);
      return Math.round(res * 10000) / 10000;
    }
    const dimSize = outShape[idx];
    const arr = new Array(dimSize);
    for (let i = 0; i < dimSize; i++) {
      arr[i] = build(idx + 1, [...coord, i]);
    }
    return arr;
  }

  if (outShape.length === 0) {
    const va = typeof tensorA === 'number' ? tensorA : Number(tensorA);
    const vb = typeof tensorB === 'number' ? tensorB : Number(tensorB);
    return Math.round(applyOp(va, vb) * 10000) / 10000;
  }
  return build(0, []);
}

/**
 * 执行多维轴规约求和
 */
function computeReduction(
  tensorA: any,
  shapeA: number[],
  normalizedAxes: Set<number>,
  keepdims: boolean
): any {
  // 展平多维坐标寻址
  function getVal(tensor: any, coord: number[]): number {
    let curr = tensor;
    for (const c of coord) curr = curr[c];
    return curr;
  }

  const outShape: number[] = [];
  for (let i = 0; i < shapeA.length; i++) {
    if (normalizedAxes.has(i)) {
      if (keepdims) outShape.push(1);
    } else {
      outShape.push(shapeA[i]);
    }
  }

  // 递归累加规约轴
  function sumOverAxes(fixedOutCoord: number[]): number {
    let sum = 0;
    function walkAxes(axisIdx: number, currentInCoord: number[]): void {
      if (axisIdx === shapeA.length) {
        sum += getVal(tensorA, currentInCoord);
        return;
      }
      if (normalizedAxes.has(axisIdx)) {
        for (let k = 0; k < shapeA[axisIdx]; k++) {
          walkAxes(axisIdx + 1, [...currentInCoord, k]);
        }
      } else {
        // 非规约轴的值直接由 fixedOutCoord 给出
        let outIdx = 0;
        for (let j = 0; j < axisIdx; j++) {
          if (!normalizedAxes.has(j) || keepdims) outIdx++;
        }
        walkAxes(axisIdx + 1, [...currentInCoord, fixedOutCoord[outIdx]]);
      }
    }
    walkAxes(0, []);
    return Math.round(sum * 10000) / 10000;
  }

  function buildOut(dimIdx: number, coord: number[]): any {
    if (dimIdx === outShape.length) {
      return sumOverAxes(coord);
    }
    const dimSize = outShape[dimIdx];
    const arr = new Array(dimSize);
    for (let i = 0; i < dimSize; i++) {
      arr[i] = buildOut(dimIdx + 1, [...coord, i]);
    }
    return arr;
  }

  if (outShape.length === 0) {
    return sumOverAxes([]);
  }
  return buildOut(0, []);
}

/**
 * 纯 TypeScript 数值参考探针执行入口。
 * 核心升级：严格绑定用户给定的实际形状，真实计算出对应维度的数值结果。
 * 若包含未定符号维度，明确返回未评估且不假装运行。
 */
export function runNumericalReferenceProbe(
  templateKind: TemplateKind,
  params: {
    shapeA: string;
    shapeB?: string;
    operator?: '+' | '-' | '*' | '/';
    axes?: number[];
    keepdims?: boolean;
    seed?: number;
  }
): NumericalProbeResult {
  const seed = params.seed ?? 42;

  try {
    if (templateKind === 'matmul') {
      const deriv = deriveMatMul(params.shapeA, params.shapeB || '');
      if (!deriv.success) {
        return {
          success: false,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: true,
          counterExampleReport: `Shape 静态推导冲突: ${deriv.error}`,
          error: deriv.error,
          errorCode: deriv.errorCode,
          explanation: deriv.explanation
        };
      }

      // 如果未完全是数值（包含符号维度如 B, M, K），严禁假装数值运行
      if (!deriv.isConcrete || !deriv.numericOutputShape) {
        return {
          success: true,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: false,
          explanation: `公式形状推导成功 (${deriv.outputShapeStr})；由于包含未定符号维度，未绑定具体数值矩阵，未执行参考数值计算。`
        };
      }

      const parseA = parseShapeString(params.shapeA);
      const parseB = parseShapeString(params.shapeB || '');
      const numA = parseA.numericShape!;
      const numB = parseB.numericShape!;

      // 预算安全检查
      const budgetA = checkTensorBudget(numA, '张量 A');
      if (!budgetA.ok) {
        return {
          success: false,
          evaluated: false,
          budgetExceeded: true,
          hasNonFinite: false,
          hasCounterExample: false,
          error: budgetA.error,
          errorCode: 'TENSOR_BUDGET_EXCEEDED',
          explanation: budgetA.error!
        };
      }
      const budgetB = checkTensorBudget(numB, '张量 B');
      if (!budgetB.ok) {
        return {
          success: false,
          evaluated: false,
          budgetExceeded: true,
          hasNonFinite: false,
          hasCounterExample: false,
          error: budgetB.error,
          errorCode: 'TENSOR_BUDGET_EXCEEDED',
          explanation: budgetB.error!
        };
      }

      // 按照用户输入的真实 shape 动态生成确定性样本数据
      const sampleA = generateDeterministicTensor(numA, seed);
      const sampleB = generateDeterministicTensor(numB, seed + 7);

      // 真实执行多维矩阵乘法
      const actualOut = computeMatMul(sampleA, numA, sampleB, numB);
      const hasNonFinite = containsNonFinite(actualOut);

      return {
        success: !hasNonFinite,
        evaluated: true,
        actualOutputShape: deriv.numericOutputShape,
        sampleOutputPreview: extractSamplePreview(actualOut, 5),
        sampleShapeA: numA,
        sampleShapeB: numB,
        sampleInputA: sampleA,
        sampleInputB: sampleB,
        referenceOutput: actualOut,
        hasNonFinite,
        hasCounterExample: false,
        deterministicSeed: seed,
        explanation: `纯TS确定性参考计算成功：真实计算 (${numA.join('×')}) @ (${numB.join('×')}) 得到 (${deriv.numericOutputShape.join('×')}) 矩阵。数值有限、无 NaN/Inf。`
      };
    } else if (templateKind === 'elementwise_broadcast') {
      const op = params.operator || '+';
      const deriv = deriveElementwiseBroadcast(params.shapeA, params.shapeB || '', op);
      if (!deriv.success) {
        return {
          success: false,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: true,
          counterExampleReport: `Shape 静态推导冲突: ${deriv.error}`,
          error: deriv.error,
          errorCode: deriv.errorCode,
          explanation: deriv.explanation
        };
      }

      if (!deriv.isConcrete || !deriv.numericOutputShape) {
        return {
          success: true,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: false,
          explanation: `广播形状推导成功 (${deriv.outputShapeStr})；由于包含未定符号维度，未绑定具体数值矩阵，未执行参考数值计算。`
        };
      }

      const parseA = parseShapeString(params.shapeA);
      const parseB = parseShapeString(params.shapeB || '');
      const numA = parseA.numericShape!;
      const numB = parseB.numericShape!;

      const budgetA = checkTensorBudget(numA, '张量 A');
      if (!budgetA.ok) {
        return {
          success: false,
          evaluated: false,
          budgetExceeded: true,
          hasNonFinite: false,
          hasCounterExample: false,
          error: budgetA.error,
          errorCode: 'TENSOR_BUDGET_EXCEEDED',
          explanation: budgetA.error!
        };
      }
      const budgetB = checkTensorBudget(numB, '张量 B');
      if (!budgetB.ok) {
        return {
          success: false,
          evaluated: false,
          budgetExceeded: true,
          hasNonFinite: false,
          hasCounterExample: false,
          error: budgetB.error,
          errorCode: 'TENSOR_BUDGET_EXCEEDED',
          explanation: budgetB.error!
        };
      }

      const sampleA = generateDeterministicTensor(numA, seed);
      const sampleB = generateDeterministicTensor(numB, seed + 11);

      const actualOut = computeBroadcast(sampleA, numA, sampleB, numB, deriv.numericOutputShape, op);
      const hasNonFinite = containsNonFinite(actualOut);

      return {
        success: !hasNonFinite,
        evaluated: true,
        actualOutputShape: deriv.numericOutputShape,
        sampleOutputPreview: extractSamplePreview(actualOut, 5),
        sampleShapeA: numA,
        sampleShapeB: numB,
        sampleInputA: sampleA,
        sampleInputB: sampleB,
        referenceOutput: actualOut,
        hasNonFinite,
        hasCounterExample: false,
        deterministicSeed: seed,
        explanation: `纯TS逐元素广播计算成功：实际执行 (${numA.join('×')}) ${op} (${numB.join('×')}) 得到 (${deriv.numericOutputShape.join('×')})。无 NaN/Inf。`
      };
    } else if (templateKind === 'reduction_sum') {
      const axes = params.axes || [0];
      const keepdims = Boolean(params.keepdims);
      const deriv = deriveReductionSum(params.shapeA, axes, keepdims);
      if (!deriv.success) {
        return {
          success: false,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: true,
          counterExampleReport: `Shape 静态推导冲突: ${deriv.error}`,
          error: deriv.error,
          errorCode: deriv.errorCode,
          explanation: deriv.explanation
        };
      }

      if (!deriv.isConcrete || !deriv.numericOutputShape) {
        return {
          success: true,
          evaluated: false,
          hasNonFinite: false,
          hasCounterExample: false,
          explanation: `规约求和形状推导成功 (${deriv.outputShapeStr})；由于包含未定符号维度，未绑定具体数值矩阵，未执行参考数值计算。`
        };
      }

      const parseA = parseShapeString(params.shapeA);
      const numA = parseA.numericShape!;
      const budgetA = checkTensorBudget(numA, '张量 A');
      if (!budgetA.ok) {
        return {
          success: false,
          evaluated: false,
          budgetExceeded: true,
          hasNonFinite: false,
          hasCounterExample: false,
          error: budgetA.error,
          errorCode: 'TENSOR_BUDGET_EXCEEDED',
          explanation: budgetA.error!
        };
      }

      const sampleA = generateDeterministicTensor(numA, seed);
      const rankA = numA.length;
      const normalizedAxes = new Set<number>();
      for (const a of axes) {
        let norm = a;
        if (norm < 0) norm += rankA;
        normalizedAxes.add(norm);
      }

      const actualOut = computeReduction(sampleA, numA, normalizedAxes, keepdims);
      const hasNonFinite = containsNonFinite(actualOut);

      return {
        success: !hasNonFinite,
        evaluated: true,
        actualOutputShape: deriv.numericOutputShape,
        sampleOutputPreview: extractSamplePreview(actualOut, 5),
        sampleShapeA: numA,
        sampleInputA: sampleA,
        referenceOutput: actualOut,
        hasNonFinite,
        hasCounterExample: false,
        deterministicSeed: seed,
        explanation: `纯TS规约求和计算成功：沿轴 ${Array.from(normalizedAxes).join(',')} 规约得到形状 (${deriv.numericOutputShape.join('×')})。无 NaN/Inf。`
      };
    }

    return {
      success: false,
      evaluated: false,
      hasNonFinite: false,
      hasCounterExample: true,
      error: '未知算子模板',
      explanation: '不支持的算子模板'
    };
  } catch (err) {
    return {
      success: false,
      evaluated: false,
      hasNonFinite: false,
      hasCounterExample: true,
      error: String((err as Error).message || err),
      explanation: '数值计算执行过程异常'
    };
  }
}
