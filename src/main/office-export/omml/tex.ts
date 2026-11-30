/**
 * 最小 TeX → OMML 翻译器（支持范围明确、可诊断）。
 *
 * 覆盖：数字/字母变量、希腊字母、常见运算符、上标 ^、下标 _、\frac、\sqrt、
 * \sum/\prod/\int 等 n 元运算符、\left…\right 定界符、\begin{matrix|pmatrix|
 * bmatrix|cases}…\end{…} 矩阵与分段函数、\text。
 *
 * 不支持的宏不会静默丢弃：返回 diagnostics（code='unsupported-command'），
 * 调用方按任务要求保留原 LaTeX 并列入降级清单。
 */
import {
  delimiter,
  equationArray,
  escapeXml,
  fraction,
  group,
  mathRun,
  mathVar,
  matrix,
  nary,
  oMath,
  radical,
  subSuperscript,
  subscript,
  superscript,
} from './builders';

export interface TexDiagnostic {
  code: string;
  detail: string;
  latex: string;
}

export interface TexTranslation {
  omml: string;
  diagnostics: TexDiagnostic[];
  ok: boolean;
}

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ',
  nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const SYMBOLS: Record<string, string> = {
  times: '×', cdot: '⋅', div: '÷', pm: '±', mp: '∓', ast: '∗',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈',
  equiv: '≡', to: '→', rightarrow: '→', leftarrow: '←', in: '∈', notin: '∉',
  subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀', exists: '∃',
  partial: '∂', nabla: '∇', infty: '∞', angle: '∠', perp: '⊥', propto: '∝',
  ldots: '…', cdots: '⋯', prime: '′',
};

const FN_NAMES = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'log', 'ln', 'exp', 'max', 'min', 'gcd'];

const WHITESPACE_CMDS = ['quad', 'qquad', 'space', 'thinspace'];

const MATRIX_ENVS: Record<string, { begin: string; end: string }> = {
  matrix: { begin: '', end: '' },
  pmatrix: { begin: '(', end: ')' },
  bmatrix: { begin: '[', end: ']' },
  vmatrix: { begin: '|', end: '|' },
  Bmatrix: { begin: '{', end: '}' },
};

interface ParseOptions {
  stopRowBreak?: boolean;
  endEnv?: string;
  stopRight?: boolean;
}

class TexParser {
  private i = 0;
  private readonly diagnostics: TexDiagnostic[] = [];

  constructor(private readonly src: string) {}

  public parse(): TexTranslation {
    const body = this.parseList(new Set<string>(), {});
    const omml = oMath(body);
    return { omml, diagnostics: this.diagnostics, ok: this.diagnostics.length === 0 };
  }

  private diag(code: string, detail: string): void {
    this.diagnostics.push({ code, detail, latex: this.src });
  }

  private atEnd(): boolean {
    return this.i >= this.src.length;
  }

  private peek(): string | undefined {
    return this.src[this.i];
  }

  private parseList(stops: Set<string>, opts: ParseOptions): string {
    const atoms: string[] = [];
    while (!this.atEnd()) {
      const c = this.src[this.i];
      if (opts.stopRowBreak && this.src.startsWith('\\\\', this.i)) break;
      if (opts.endEnv && this.src.startsWith(`\\end{${opts.endEnv}}`, this.i)) break;
      if (opts.stopRight && this.src.startsWith('\\right', this.i)) break;
      if (stops.has(c)) break;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        this.i += 1;
        continue;
      }
      if (c === '}') {
        this.diag('unmatched-close-brace', `位置 ${this.i} 出现多余 '}'`);
        this.i += 1;
        continue;
      }
      if (c === '^' || c === '_') {
        this.i += 1;
        const script = this.parseAtom(stops, opts);
        const base = atoms.pop() ?? '';
        atoms.push(this.attachScript(c, base, script));
        continue;
      }
      atoms.push(this.parseAtom(stops, opts));
    }
    return group(atoms);
  }

  private attachScript(kind: string, base: string, script: string): string {
    if (kind === '^') {
      const m = /^<m:sSub><m:e>([\s\S]*)<\/m:e><m:sub>([\s\S]*)<\/m:sub><\/m:sSub>$/.exec(base);
      if (m) return subSuperscript(m[1], m[2], script);
      return superscript(base, script);
    }
    const m = /^<m:sSup><m:e>([\s\S]*)<\/m:e><m:sup>([\s\S]*)<\/m:sup><\/m:sSup>$/.exec(base);
    if (m) return subSuperscript(m[1], script, m[2]);
    return subscript(base, script);
  }

  private parseAtom(stops: Set<string>, opts: ParseOptions): string {
    const c = this.src[this.i];
    if (c === '{') {
      this.i += 1;
      const inner = this.parseList(new Set<string>(['}']), opts);
      if (this.peek() === '}') this.i += 1;
      else this.diag('unclosed-group', `位置 ${this.i} 缺少 '}'`);
      return inner;
    }
    if (c === '\\') return this.parseCommand(stops, opts);
    if (/[0-9.]/.test(c)) {
      let digits = '';
      while (!this.atEnd() && /[0-9.]/.test(this.src[this.i])) digits += this.src[this.i++];
      return mathRun(digits);
    }
    if (/[a-zA-Z]/.test(c)) {
      this.i += 1;
      return mathVar(c);
    }
    this.i += 1;
    if (c === '&') {
      this.diag('unexpected-alignment', `位置 ${this.i} 出现矩阵外的 '&'`);
    }
    return mathRun(c);
  }

  private parseCommand(stops: Set<string>, opts: ParseOptions): string {
    this.i += 1;
    if (this.atEnd()) return '';
    const c = this.src[this.i];
    if (/[a-zA-Z]/.test(c)) {
      let name = '';
      while (!this.atEnd() && /[a-zA-Z]/.test(this.src[this.i])) name += this.src[this.i++];
      return this.dispatch(name, stops, opts);
    }
    this.i += 1;
    if (c === '\\') return mathRun(' ');
    if (c === '{') return mathRun('{');
    if (c === '}') return mathRun('}');
    if (c === ' ') return '';
    return mathRun(c);
  }

  private dispatch(name: string, stops: Set<string>, opts: ParseOptions): string {
    if (name in GREEK) return mathVar(GREEK[name]);
    if (name in SYMBOLS) return mathRun(SYMBOLS[name]);
    if (FN_NAMES.includes(name)) return mathRun(name);
    if (WHITESPACE_CMDS.includes(name) || name === ',' || name === ':' || name === ';' || name === '!') return '';
    switch (name) {
      case 'frac':
        return fraction(this.parseAtom(stops, opts), this.parseAtom(stops, opts));
      case 'sqrt': {
        let degree: string | undefined;
        if (this.peek() === '[') {
          this.i += 1;
          degree = this.parseList(new Set<string>([']']), opts);
          if (this.peek() === ']') this.i += 1;
        }
        return radical(this.parseAtom(stops, opts), degree);
      }
      case 'sum':
      case 'prod':
        return this.parseNary(name === 'sum' ? '∑' : '∏', 'undOvr', stops, opts);
      case 'int':
      case 'iint':
      case 'oint':
        return this.parseNary(name === 'int' ? '∫' : name === 'iint' ? '∬' : '∮', 'subSup', stops, opts);
      case 'lim':
        return mathRun('lim');
      case 'left':
        return this.parseLeftRight(stops, opts);
      case 'begin':
        return this.parseBegin(stops, opts);
      case 'text': {
        const raw = this.readRawGroup();
        return mathRun(raw);
      }
      default:
        this.diag('unsupported-command', `不支持的宏 \\${name}`);
        return mathRun(`\\${name}`);
    }
  }

  private parseNary(char: string, limitLocation: string, stops: Set<string>, opts: ParseOptions): string {
    let sub = '';
    let sup = '';
    for (let round = 0; round < 2; round += 1) {
      if (this.peek() === '_') {
        this.i += 1;
        sub = this.parseAtom(stops, opts);
      } else if (this.peek() === '^') {
        this.i += 1;
        sup = this.parseAtom(stops, opts);
      } else break;
    }
    const body = this.parseList(stops, opts);
    return nary(char, sub, sup, body, limitLocation);
  }

  private parseLeftRight(stops: Set<string>, opts: ParseOptions): string {
    const begin = this.readDelimiter();
    const body = this.parseList(stops, { ...opts, stopRight: true });
    if (this.src.startsWith('\\right', this.i)) {
      this.i += '\\right'.length;
      const end = this.readDelimiter();
      return delimiter(begin, end, body);
    }
    this.diag('missing-right', '\\left 缺少配对的 \\right');
    return delimiter(begin, '', body);
  }

  private readDelimiter(): string {
    while (this.peek() === ' ') this.i += 1;
    const c = this.peek();
    if (c === undefined) return '';
    if (c === '\\') {
      this.i += 1;
      let name = '';
      while (!this.atEnd() && /[a-zA-Z]/.test(this.src[this.i])) name += this.src[this.i++];
      const map: Record<string, string> = { '{': '{', '}': '}', lvert: '|', rvert: '|', vert: '|', Vert: '‖', langle: '⟨', rangle: '⟩' };
      return map[name] ?? '';
    }
    this.i += 1;
    if (c === '.') return '';
    return c;
  }

  private parseBegin(stops: Set<string>, opts: ParseOptions): string {
    const env = this.readRawGroup();
    if (env === 'cases') return this.parseCases();
    const wrap = MATRIX_ENVS[env];
    if (!wrap) {
      this.diag('unsupported-environment', `不支持的环境 ${env}`);
      return this.consumeEnvironmentRaw(env);
    }
    const rows = this.parseRowCells(env);
    const body = matrix(rows);
    if (wrap.begin || wrap.end) return delimiter(wrap.begin, wrap.end, body);
    return `<m:m><m:mPr><m:baseJc m:val="center"/></m:mPr>${body.replace(/^<m:m>|<\/m:m>$/g, '')}</m:m>`;
  }

  private parseCases(): string {
    const rows = this.parseRowCells('cases');
    const joined = rows.map((row) => row.join(mathRun('\u2003')));
    return delimiter('{', '', equationArray(joined));
  }

  private parseRowCells(env: string): string[][] {
    const rows: string[][] = [];
    let cells: string[] = [];
    for (;;) {
      const cell = this.parseList(new Set<string>(['&']), { stopRowBreak: true, endEnv: env });
      cells.push(cell);
      if (this.src.startsWith('\\\\', this.i)) {
        this.i += 2;
        rows.push(cells);
        cells = [];
        continue;
      }
      if (this.src.startsWith(`\\end{${env}}`, this.i)) {
        this.i += `\\end{${env}}`.length;
        rows.push(cells);
        break;
      }
      if (this.peek() === '&') {
        this.i += 1;
        continue;
      }
      this.diag('unterminated-environment', `环境 ${env} 未找到 \\end{${env}}`);
      rows.push(cells);
      break;
    }
    return rows;
  }

  private readRawGroup(): string {
    while (this.peek() === ' ') this.i += 1;
    if (this.peek() !== '{') {
      this.diag('expected-group', `位置 ${this.i} 期望 '{'`);
      return '';
    }
    this.i += 1;
    let depth = 1;
    let raw = '';
    while (!this.atEnd() && depth > 0) {
      const c = this.src[this.i];
      if (c === '{') depth += 1;
      else if (c === '}') {
        depth -= 1;
        if (depth === 0) {
          this.i += 1;
          break;
        }
      }
      raw += c;
      this.i += 1;
    }
    return raw;
  }

  private consumeEnvironmentRaw(env: string): string {
    const end = `\\end{${env}}`;
    const start = this.i;
    const idx = this.src.indexOf(end, this.i);
    if (idx >= 0) {
      this.i = idx + end.length;
      return escapeXml(this.src.slice(start, idx));
    }
    this.i = this.src.length;
    return escapeXml(this.src.slice(start));
  }
}

/** 将一段 TeX 翻译为 OMML（`<m:oMath>…</m:oMath>`）。 */
export function translateTex(latex: string): TexTranslation {
  const result = new TexParser(latex).parse();
  // A partial conversion loses source syntax (braces, spaces and subscripts).
  // Keep failed input as escaped editable text, together with its diagnostics.
  return result.ok ? result : { ...result, omml: oMath(mathRun(latex)) };
}
