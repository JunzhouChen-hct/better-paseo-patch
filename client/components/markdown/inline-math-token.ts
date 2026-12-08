import type { Token, Tokens } from "../../vendor/marked";
import { codeLanguage, fenceClosed } from "./render/text";

export interface InlineMathToken extends Tokens.Generic {
  type: "mathInline";
  text: string;
}

export function isEscaped(src: string, index: number): boolean {
  let at = index;
  while (at > 0 && src[at - 1] === "\\") at--;
  return (index - at) % 2 === 1;
}

function readInlineMath(src: string): InlineMathToken | undefined {
  const dollar = src[0] === "$" && src[1] !== "$";
  const close = dollar ? "$" : src.startsWith("\\(") ? "\\)" : src.startsWith("\\[") ? "\\]" : undefined;
  if (!close) return undefined;
  const width = dollar ? 1 : 2;
  // Inline TeX stays on one line. Give code spans and subsequent Markdown
  // back to marked if a stray dollar sign precedes them.
  const limit = Math.min(src.length, 4096 + width * 2);
  for (let at = width; at < limit; at++) {
    const char = src[at];
    if (char === "\n" || char === "`") return undefined;
    if (!src.startsWith(close, at) || isEscaped(src, at)) continue;
    const body = src.slice(width, at);
    const text = body.trim();
    if (dollar) {
      const next = src[at + 1] ?? "";
      const mathLike = /[\\_^=+*/×÷±≤≥≠-]/.test(text) || /^[A-Za-z\u0370-\u03ff\u1f00-\u1fff\d]+(?:\.\d+)?$/.test(text);
      if (next === "$" || (/\d/.test(next) && (!mathLike || /^\d/.test(text)))) return undefined;
      if (body !== text && !mathLike) return undefined;
    }
    if (text) return { type: "mathInline", raw: src.slice(0, at + width), text };
    return undefined;
  }
  return undefined;
}

export function inlineMathTokenizer(src: string): Tokens.Generic | undefined {
  // Block delimiters in a sentence are literal. Consume both dollars so the
  // second dollar cannot pair with a later inline opener.
  if (src.startsWith("$$")) return { type: "text", raw: "$$", text: "$$" };
  return readInlineMath(src);
}

export function inlineMathStart(src: string): number | undefined {
  const candidates = /\$+|\\[([]/g;
  for (const candidate of src.matchAll(candidates)) {
    const at = candidate.index;
    if (!isEscaped(src, at) && readInlineMath(src.slice(at))) return at;
  }
  return undefined;
}

const GREEK = String.raw`\u0370-\u03ff\u1f00-\u1fff`;
const LETTER = String.raw`[A-Za-z${GREEK}]`;
const DECIMAL = String.raw`(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?`;
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻";
const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉₊₋";
const SCRIPT_VALUES = "0123456789+-";
const UNICODE_SCRIPT = `[${SUPERSCRIPTS}${SUBSCRIPTS}]`;
const SCRIPT_ARGUMENT = String.raw`(?:\{[A-Za-z${GREEK}\d+\-]{1,24}\}|${LETTER}|[+-]?\d{1,6})`;
const SUBSCRIPT = String.raw`(?:_${SCRIPT_ARGUMENT}|[${SUBSCRIPTS}]{1,6})`;
const SUPERSCRIPT = String.raw`(?:\^${SCRIPT_ARGUMENT}|[${SUPERSCRIPTS}]{1,6})`;
const RELATION = String.raw`(?:<=|>=|!=|[=<>≤≥≠≈≡∝])`;
const OPERATOR = String.raw`(?:${RELATION}|[+\-−–×÷·*/±])`;
// 关系式和脚标为裸公式的起点，路径、文件名和普通标识符按字面保留。
const BARE_START = new RegExp(String.raw`√|${LETTER}(?=[_^(]|${UNICODE_SCRIPT}|[ \t]*${RELATION})|${DECIMAL}(?=\^|${UNICODE_SCRIPT}|[ \t]*[×÷±])`, "g");
const BARE_PRECEDING = new RegExp(String.raw`[\w${GREEK}./\\@:#%$+\-]`);
const TERM_PREFIX = /^[+\-−]?(?:√[ \t]*)?/;
const LEADING_ATOM = new RegExp(String.raw`^(?:${DECIMAL}(?:%|${LETTER})?|${LETTER})`, "u");
const SCRIPTS = new RegExp(String.raw`^(?:${SUBSCRIPT}${SUPERSCRIPT}?|${SUPERSCRIPT}${SUBSCRIPT}?)`, "u");
const NEXT_OPERATOR = new RegExp(String.raw`^[ \t]*${OPERATOR}[ \t]*`, "u");
const INVALID_TAIL = new RegExp(String.raw`^(?:[\w${GREEK}/\\@:#%$^*(]|${UNICODE_SCRIPT}|\.[\w]|[ \t]*${OPERATOR})`);
const MATH_SIGNAL = new RegExp(`[_^=<>≤≥≠≈≡∝×÷±√\\\\]|${UNICODE_SCRIPT}`, "u");
const GREEK_OR_FUNCTIONS = "alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|infty|sin|cos|tan|log|ln|exp|sum|prod|int|iint|oint|partial|nabla";
const COMMAND_ATOM = String.raw`\\(?:[dt]?frac|sqrt|binom|overline|underline|vec|hat|bar|dot|ddot|boxed|cancel|ce|pu|SI|SIrange|qty|qtyrange|si|unit|num|numrange|textcolor|eqref|ref|${GREEK_OR_FUNCTIONS})(?![A-Za-z])`;
const BARE_COMMAND = new RegExp(COMMAND_ATOM, "g");
const LEADING_COMMAND = new RegExp(`^${COMMAND_ATOM}`);
const COMMAND_NO_ARGUMENTS = new RegExp(`^\\\\(?:${GREEK_OR_FUNCTIONS})$`);
const BARE_ARGUMENTS: Readonly<Record<string, number>> = {
  frac: 2, dfrac: 2, tfrac: 2, binom: 2, SI: 2, qty: 2, SIrange: 3, qtyrange: 3, numrange: 2, textcolor: 2,
};

/** 返回一段平衡的大括号参数的结束位置。 */
export function mathArgumentEnd(source: string, start: number): number | undefined {
  if (source[start] !== "{") return undefined;
  let depth = 1;
  for (let at = start + 1; at < source.length; at++) {
    const char = source[at];
    if (char === "\\") { at++; continue; }
    if (char === "{") depth++;
    if (char === "}" && --depth === 0) return at + 1;
  }
  return undefined;
}

function bareCommandEnd(source: string, start: number, command: string): number | undefined {
  let at = start + command.length;
  if (COMMAND_NO_ARGUMENTS.test(command)) return at;
  const options = /^[ \t]*\[[^\]\n]*\]/.exec(source.slice(at));
  if (options) at += options[0].length;
  for (let n = 0; n < (BARE_ARGUMENTS[command.slice(1)] ?? 1); n++) {
    at += /^[ \t]*/.exec(source.slice(at))![0].length;
    const end = mathArgumentEnd(source.slice(0, start + 4096), at);
    if (end === undefined || source.slice(at, end).includes("\n")) return undefined;
    at = end;
  }
  return at;
}

function termEnd(source: string, start: number, depth: number): number | undefined {
  const body = start + TERM_PREFIX.exec(source.slice(start))![0].length;
  const head = source.slice(body);
  const command = LEADING_COMMAND.exec(head)?.[0];
  const atom = command ? bareCommandEnd(source, body, command) : undefined;
  let end = atom ?? body + (LEADING_ATOM.exec(head)?.[0].length ?? 0);
  const hasAtom = end > body;
  if (source[end] === "(" && depth < 3) {
    const inner = expressionEnd(source, end + /^\([ \t]*/.exec(source.slice(end))![0].length, depth + 1);
    if (inner !== undefined) {
      const close = /^[ \t]*\)/.exec(source.slice(inner));
      if (close) end = inner + close[0].length;
    }
  }
  if (!hasAtom && end === body) return undefined;
  return end + (SCRIPTS.exec(source.slice(end))?.[0].length ?? 0);
}

function normalizeBareText(text: string): string {
  return text.replace(/(\d+(?:\.\d+)?|\.\d+)[eE]([+-]?\d+)(?!\d)/g, "$1\\times 10^{$2}")
    .replace(/([_^])([+-]?\d+)(?![\d{])/g, "$1{$2}")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, value => `^{${[...value].map(char => SCRIPT_VALUES[SUPERSCRIPTS.indexOf(char)]).join("")}}`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]+/g, value => `_{${[...value].map(char => SCRIPT_VALUES[SUBSCRIPTS.indexOf(char)]).join("")}}`)
    .replace(/√[ \t]*(\([^()]*\)|[A-Za-z\u0370-\u03ff\u1f00-\u1fff\d.]+(?:[_^]\{[^{}]+\})?)/g, "\\sqrt{$1}")
    .replace(/%/g, "\\%")
    .replace(/[−–]/g, "-").replace(/\*/g, "\\times ")
    .replace(/<=/g, "\\leq ").replace(/>=/g, "\\geq ").replace(/!=/g, "\\ne ");
}

function normalizeBareExpression(raw: string): string {
  let text = "", end = 0;
  for (const match of raw.matchAll(BARE_COMMAND)) {
    if (match.index < end) continue;
    const stop = bareCommandEnd(raw, match.index, match[0]);
    if (stop === undefined) continue;
    text += normalizeBareText(raw.slice(end, match.index)) + raw.slice(match.index, stop);
    end = stop;
  }
  return text + normalizeBareText(raw.slice(end));
}

function expressionEnd(source: string, start: number, depth = 0): number | undefined {
  let end = termEnd(source, start, depth);
  if (end === undefined) return undefined;
  for (let count = 0; count < 32; count++) {
    const rest = source.slice(end);
    const operator = NEXT_OPERATOR.exec(rest) ?? (depth > 0 ? /^[ \t]*,[ \t]*/.exec(rest) : null);
    if (!operator) return end;
    const next = termEnd(source, end + operator[0].length, depth);
    if (next === undefined) return undefined;
    end = next;
  }
  return end;
}

function splitBareMath(token: Tokens.Text): Token[] | undefined {
  const source = token.raw;
  if (token.escaped || token.text !== source || !MATH_SIGNAL.test(source)) return undefined;

  const result: Token[] = [];
  let end = 0;
  const candidates = [...source.matchAll(BARE_START), ...source.matchAll(BARE_COMMAND)]
    .sort((a, b) => a.index - b.index);
  for (const match of candidates) {
    const start = match.index;
    if (start < end || isEscaped(source, start)) continue;
    if (start > 0 && BARE_PRECEDING.test(source[start - 1]!)) continue;
    const stop = expressionEnd(source, start);
    if (stop === undefined) continue;
    const raw = source.slice(start, stop);
    if (!MATH_SIGNAL.test(raw) || INVALID_TAIL.test(source.slice(stop))) continue;
    const literal = source.slice(end, start);
    if (literal) result.push({ type: "text", raw: literal, text: literal });
    const math: InlineMathToken = { type: "mathInline", raw, text: normalizeBareExpression(raw) };
    result.push(math);
    end = start + math.raw.length;
  }
  if (!result.length) return undefined;
  const tail = source.slice(end);
  if (tail) result.push({ type: "text", raw: tail, text: tail });
  return result;
}

/** 只在 Markdown 已分出的正文中识别裸公式，保留代码和链接的字面内容。 */
export function recognizeBareMath(tokens: Token[]): Token[] {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === "link" || token.type === "image") continue;
    if (token.type === "list") {
      for (const item of (token as Tokens.List).items) recognizeBareMath(item.tokens);
    } else if (token.type === "table") {
      const table = token as Tokens.Table;
      for (const row of [table.header, ...table.rows]) for (const cell of row) recognizeBareMath(cell.tokens);
    } else if ((token as Tokens.Generic).tokens) {
      recognizeBareMath((token as Tokens.Generic).tokens!);
    } else if (token.type === "text") {
      const previous = tokens[index - 1];
      const next = tokens[index + 1];
      if (previous?.type === "escape" && previous.raw === "\\$" && next?.type === "escape" && next.raw === "\\$") continue;
      const split = splitBareMath(token as Tokens.Text);
      if (!split) continue;
      tokens.splice(index, 1, ...split);
      index += split.length - 1;
    }
  }
  return tokens;
}

/** Escape formula pipes for GFM's cell splitter, which removes the escape. */
export function protectMathTablePipes(line: string): string {
  if (!line.includes("|") || !/\$|\\[([]/.test(line)) return line;
  const boundary = /`+|\$+|\\[([]/g;
  let sourceStart = 0;
  let result = "";
  for (let match = boundary.exec(line); match; match = boundary.exec(line)) {
    const at = match.index;
    const marker = match[0];
    if (isEscaped(line, at)) continue;
    if (marker[0] === "`") {
      const afterOpening = boundary.lastIndex;
      // A code span closes at the next backtick run of the same length.
      let end = boundary.exec(line);
      while (end && end[0] !== marker) end = boundary.exec(line);
      if (!end) boundary.lastIndex = afterOpening;
      continue;
    }
    if (marker[0] === "$" && marker.length > 1) continue;
    const math = readInlineMath(line.slice(at));
    if (!math) continue;
    const escaped = math.raw.replace(/\|/g, (pipe, offset: number) =>
      isEscaped(math.raw, offset) ? pipe : "\\|");
    result += line.slice(sourceStart, at) + escaped;
    sourceStart = at + math.raw.length;
    boundary.lastIndex = sourceStart;
  }
  return result + line.slice(sourceStart);
}

export function hasInlineMath(tokens: readonly Token[] | undefined): boolean {
  return tokens?.some(token => token.type === "mathInline" || hasInlineMath((token as Tokens.Generic).tokens)) ?? false;
}

export function isMathFence(language: string | undefined, raw: string): boolean {
  return /^(?:math|tex-math|latex-math)$/i.test(codeLanguage(language)) && fenceClosed(raw);
}

/** 收集同一条回复里显式编号的公式标签。 */
export function collectMathLabels(tokens: readonly Token[], labels = new Map<string, string>()): ReadonlyMap<string, string> {
  for (const token of tokens) {
    const math = token as Tokens.Generic;
    if ((token.type === "math" && math.closed) ||
      (token.type === "code" && isMathFence(math.lang, math.raw))) {
      const rows = (math.text as string).split(/\\\\(?:\[[^\]\n]*\])?/);
      for (const row of rows) {
        const tag = /\\tag\*?\s*\{([\w.+-]{1,32})\}/.exec(row)?.[1];
        const label = /\\label\s*\{([\w:./-]{1,80})\}/.exec(row)?.[1];
        if (label && tag && !labels.has(label)) labels.set(label, tag);
      }
    } else if (token.type === "list") {
      for (const item of (token as Tokens.List).items) collectMathLabels(item.tokens, labels);
    } else if (math.tokens) {
      collectMathLabels(math.tokens, labels);
    }
  }
  return labels;
}

export function resolveMathReferences(tex: string, labels: ReadonlyMap<string, string> | undefined): string {
  if (!labels?.size || !tex.includes("ref")) return tex;
  return tex.replace(/\\(eqref|ref)\s*\{([\w:./-]{1,80})\}/g, (raw, command, label, index) => {
    const tag = labels.get(label);
    if (!tag || isEscaped(tex, index)) return raw;
    return command === "eqref" ? `\\text{(${tag})}` : `\\text{${tag}}`;
  });
}
