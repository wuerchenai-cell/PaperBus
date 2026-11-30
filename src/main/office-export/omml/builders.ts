/**
 * OMML（Office Math Markup Language）构建器。
 *
 * 只生成结构字符串，不依赖任何第三方库；由 DOCX/PPTX writer 注入到
 * word/document.xml 或 ppt slide XML。所有公式均为真正可编辑的 OMML 结构，
 * 不是位图。
 *
 * 命名空间前缀 `m` 由宿主文档声明（docx 生成的 document.xml 已含 xmlns:m）。
 */

const XML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function escapeXml(value: string): string {
  return value.replace(/[&<>"]/g, (c) => XML_ESCAPE[c] ?? c);
}

const MATH_FONT =
  '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

/** 一个数学 run（普通文本）。 */
export function mathRun(text: string): string {
  return `<m:r>${MATH_FONT}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

/** 一个数学 run，按变量斜体样式。 */
export function mathVar(text: string): string {
  return `<m:r><m:rPr><m:sty m:val="i"/></m:rPr>${MATH_FONT}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

export function fraction(numerator: string, denominator: string): string {
  return `<m:f><m:num>${numerator}</m:num><m:den>${denominator}</m:den></m:f>`;
}

export function superscript(base: string, script: string): string {
  return `<m:sSup><m:e>${base}</m:e><m:sup>${script}</m:sup></m:sSup>`;
}

export function subscript(base: string, script: string): string {
  return `<m:sSub><m:e>${base}</m:e><m:sub>${script}</m:sub></m:sSub>`;
}

export function subSuperscript(base: string, sub: string, sup: string): string {
  return `<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
}

/** 根式；degree 省略时为平方根。 */
export function radical(radicand: string, degree?: string): string {
  if (!degree) {
    return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${radicand}</m:e></m:rad>`;
  }
  return `<m:rad><m:deg>${degree}</m:deg><m:e>${radicand}</m:e></m:rad>`;
}

/** 定界符（括号等）。 */
export function delimiter(begin: string, end: string, body: string): string {
  return `<m:d><m:dPr><m:begChr m:val="${escapeXml(begin)}"/><m:endChr m:val="${escapeXml(end)}"/></m:dPr><m:e>${body}</m:e></m:d>`;
}

/** n 元运算符（求和/积分等）。 */
export function nary(char: string, sub: string, sup: string, body: string, limitLocation = 'undOvr'): string {
  const subPart = sub ? `<m:sub>${sub}</m:sub>` : '<m:sub/>';
  const supPart = sup ? `<m:sup>${sup}</m:sup>` : '<m:sup/>';
  return `<m:nary><m:naryPr><m:chr m:val="${escapeXml(char)}"/><m:limLoc m:val="${limitLocation}"/></m:naryPr>${subPart}${supPart}<m:e>${body}</m:e></m:nary>`;
}

/** 矩阵。rows 为行，每行为单元格 OMML 字符串数组。 */
export function matrix(rows: string[][]): string {
  const body = rows
    .map((row) => `<m:mr>${row.map((cell) => `<m:e>${cell}</m:e>`).join('')}</m:mr>`)
    .join('');
  return `<m:m>${body}</m:m>`;
}

/** 方程阵列（可用于分段函数各行）。 */
export function equationArray(rows: string[]): string {
  const body = rows.map((row) => `<m:e>${row}</m:e>`).join('');
  return `<m:eqArr>${body}</m:eqArr>`;
}

export function group(children: string[]): string {
  return children.join('');
}

export function oMath(inner: string): string {
  return `<m:oMath>${inner}</m:oMath>`;
}

export function oMathPara(inner: string): string {
  return `<m:oMathPara>${oMath(inner)}</m:oMathPara>`;
}