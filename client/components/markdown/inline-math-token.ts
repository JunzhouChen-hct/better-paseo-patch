import type { Token, Tokens } from "../../vendor/marked";
import { codeLanguage, fenceClosed, isPathLike } from "./render/text";

export interface InlineMathToken extends Tokens.Generic {
  type: "mathInline";
  text: string;
}

const MAX_INLINE_MATH_LENGTH = 4096;

export function isEscaped(src: string, index: number): boolean {
  let at = index;
  while (at > 0 && src[at - 1] === "\\") at--;
  return (index - at) % 2 === 1;
}

function readInlineMath(src: string): InlineMathToken | undefined {
  const dollar = src[0] === "$";
  const width = dollar && src[1] !== "$" ? 1 : 2;
  const close = dollar ? "$".repeat(width) : src.startsWith("\\(") ? "\\)" : src.startsWith("\\[") ? "\\]" : undefined;
  if (!close) return undefined;
  if (dollar && src[width] === "$") return undefined;
  const limit = Math.min(src.length, MAX_INLINE_MATH_LENGTH + width * 2);
  for (let at = width; at < limit; at++) {
    const char = src[at];
    if (char === "`" || (char === "\n" && /^\n[ \t]*\n/.test(src.slice(at)))) return undefined;
    if (!src.startsWith(close, at) || isEscaped(src, at)) continue;
    if (dollar && (src[at - 1] === "$" || src[at + width] === "$")) return undefined;
    const body = src.slice(width, at);
    const text = body.trim();
    if (dollar && width === 1) {
      const next = src[at + 1] ?? "";
      const mathLike = /[\\_^=+*/×÷±≤≥≠-]/.test(text) || /^[A-Za-z\u0370-\u03ff\u1f00-\u1fff\d]+(?:\.\d+)?$/.test(text);
      if (/\d/.test(next) && (!mathLike || /^\d/.test(text))) return undefined;
      if (body !== text && !mathLike) return undefined;
    }
    if (text) return { type: "mathInline", raw: src.slice(0, at + width), text };
    return undefined;
  }
  return undefined;
}

export function inlineMathTokenizer(src: string): Tokens.Generic | undefined {
  const math = readInlineMath(src);
  if (math) return math;
  const dollars = /^\$\$+/.exec(src)?.[0];
  if (dollars) return { type: "text", raw: dollars, text: dollars };
  return readMultiplicationEquation(src, 0);
}

export function inlineMathStart(src: string): number | undefined {
  const candidates = /\$+|\\[([]/g;
  for (const candidate of src.matchAll(candidates)) {
    const at = candidate.index;
    if (!isEscaped(src, at) && readInlineMath(src.slice(at))) return at;
  }
  if (INFIX_STAR.test(src)) {
    for (const candidate of src.matchAll(BARE_START)) {
      if (readMultiplicationEquation(src, candidate.index)) return candidate.index;
    }
  }
  return undefined;
}

const GREEK = String.raw`\u0370-\u03ff\u1f00-\u1fff`;
const LETTER = String.raw`[A-Za-z${GREEK}]`;
const NAME = String.raw`${LETTER}[A-Za-z0-9]{0,63}`;
const DECIMAL = String.raw`(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?`;
const NUMERIC_RATIO = new RegExp(String.raw`^${DECIMAL}[ \t]*/[ \t]*${DECIMAL}$`);
const DIGIT_GROUP = /^[,，]\d{3}(?!\d)/;
const PLOT_ACTION = String.raw`(?:绘制|画出|画)[ \t]*|\bplot[ \t]+`;
const PLOT_START = new RegExp(PLOT_ACTION, "i");
const PLOT_NAME = String.raw`${NAME}(?:_[A-Za-z0-9]{1,63})?`;
const PLOT_AXIS = String.raw`(\x60${PLOT_NAME}\x60|${PLOT_NAME})`;
const PLOT_COMPARISON = new RegExp(String.raw`(${PLOT_ACTION})${PLOT_AXIS}[ \t]+(versus|vs\.?|对)[ \t]+${PLOT_AXIS}(?![\w${GREEK}\x60/-]|\.[\w${GREEK}])`, "i");
const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻";
const SUPERSCRIPT_LETTERS = "ᵀᵗⁿⁱ";
const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉₊₋ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ";
const SCRIPT_VALUES = "0123456789+-";
const UNICODE_SCRIPT = `[${SUPERSCRIPTS}${SUPERSCRIPT_LETTERS}${SUBSCRIPTS}]`;
const ACCENTS = "[̇̈̂̃̄⃗]";
const SCRIPT_ARGUMENT = String.raw`(?:\{[A-Za-z${GREEK}\d+\-]{1,24}\}|${NAME}|[+-]?\d{1,6})`;
const SUBSCRIPT = String.raw`(?:_${SCRIPT_ARGUMENT}|[${SUBSCRIPTS}]{1,6})`;
const SUPERSCRIPT = String.raw`(?:\^${SCRIPT_ARGUMENT}|[${SUPERSCRIPTS}${SUPERSCRIPT_LETTERS}]{1,6}|[′″‴]+)`;
const RELATION = String.raw`(?:<=|>=|!=|[=<>≤≥≠≈≡∝≪≫→])`;
const TEX_OPERATOR = String.raw`\\(?:cdot|times|div|pm|mp|leq|geq|ne|approx|to)(?![A-Za-z])`;
const OPERATOR = String.raw`(?:${RELATION}|[+\-−–×÷·*/±]|${TEX_OPERATOR})`;
const BARE_START = new RegExp(String.raw`[√∂∇]|(?:${NAME}|${DECIMAL})(?=[_^(′″‴]|${ACCENTS}|${UNICODE_SCRIPT}|[ \t]*${OPERATOR})`, "g");
const BARE_PRECEDING = new RegExp(String.raw`[\w${GREEK}./\\@:#%$\x60+\-∂∇]`);
const TERM_PREFIX = /^[+\-−±]?(?:√[ \t]*)?/;
const UNIT = /^(?:°|%|[ \t]+(?:mrad|rad|deg|ms|px|Hz|km\/h|m\/s(?:\^2|²)?|mm|cm|km|m|s)(?![\w/]))/;
const NUMBER = new RegExp(`^${DECIMAL}`);
const COEFFICIENT_VARIABLE = new RegExp(`^${LETTER}`);
const LEADING_ATOM = new RegExp(String.raw`^(?:[∂∇]?${NAME}(?:${ACCENTS})*|[∂∇])`, "u");
const SCRIPTS = new RegExp(String.raw`^(?:${SUBSCRIPT}${SUPERSCRIPT}?|${SUPERSCRIPT}${SUBSCRIPT}?)`, "u");
const NEXT_OPERATOR = new RegExp(String.raw`^[ \t]*${OPERATOR}[ \t]*`, "u");
const INVALID_TAIL = new RegExp(String.raw`^(?:[\w${GREEK}/\\@:#%$\x60^*(°′″‴]|${ACCENTS}|${UNICODE_SCRIPT}|\.[\w]|[ \t]*${OPERATOR})`);
const DISTINCT_MATH = new RegExp(`[≤≥≠≈≡∝≪≫→×÷·±√∂∇°′″‴]|${ACCENTS}|${UNICODE_SCRIPT}`, "u");
const SIMPLE_ARITHMETIC = /^(?:[A-Za-z]|\d+(?:\.\d+)?)(?:[ \t]+[+*/−-][ \t]+(?:[A-Za-z]|\d+(?:\.\d+)?))+$/;
const SIGNAL = /[_^=<>\\]/;
const RELATION_SIGNAL = new RegExp(RELATION);
const ASCII_WORD_RELATION = /^([a-z]+)[ \t]*[=<>]+[ \t]*([a-z]+)$/i;
const ASCII_IDENTIFIER = /^[A-Za-z][\w]*$/;
const COMPOUND_IDENTIFIER = /^[A-Za-z][\w]*-[A-Za-z][\w]*$/;
const INFIX_STAR = /[\w)}]\*[\w(]/;
const FUNCTIONS = /\b(sin|cos|tan|arcsin|arccos|arctan|atan2|log|ln|exp)(?=\()/g;
const ACCENT_COMMANDS: Readonly<Record<string, string>> = {
  "̇": "dot", "̈": "ddot", "̂": "hat", "̃": "tilde", "̄": "bar", "⃗": "vec",
};
const ACCENTED_LETTER = new RegExp(String.raw`(\\[A-Za-z]+|${LETTER})((?:${ACCENTS})+)`, "gu");
const UNICODE_SUPERSCRIPTS = new RegExp(`[${SUPERSCRIPTS}${SUPERSCRIPT_LETTERS}]+`, "g");
const UNICODE_SUBSCRIPTS = new RegExp(`[${SUBSCRIPTS}]+`, "g");
const SCRIPT_END = new RegExp(`(?:${UNICODE_SCRIPT}|[′″‴])$`);
const GREEK_OR_FUNCTIONS = "alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|infty|sin|cos|tan|log|ln|exp|sum|prod|int|iint|oint|partial|nabla";
const COMMAND_ATOM = String.raw`\\(?:[dt]?frac|sqrt|binom|overline|underline|vec|hat|bar|dot|ddot|boxed|cancel|ce|pu|SI|SIrange|qty|qtyrange|si|unit|num|numrange|textcolor|eqref|ref|operatorname|mathbb|mathrm|mathbf|mathsf|mathcal|${GREEK_OR_FUNCTIONS})(?![A-Za-z])`;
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
    const end = mathArgumentEnd(source.slice(0, start + MAX_INLINE_MATH_LENGTH), at);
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
  const number = NUMBER.exec(head)?.[0];
  let end = atom ?? body + (number ?? LEADING_ATOM.exec(head)?.[0] ?? "").length;
  if (number) {
    const after = source.slice(end);
    end += (UNIT.exec(after)?.[0] ?? COEFFICIENT_VARIABLE.exec(after)?.[0] ?? "").length;
  }
  const hasAtom = end > body;
  const group = source[end];
  if ((group === "(" || (!hasAtom && group === "|")) && depth < 3) {
    const leadingSpace = /^[ \t]*/.exec(source.slice(end + 1))![0].length;
    const inner = expressionEnd(source, end + 1 + leadingSpace, depth + 1);
    if (inner !== undefined) {
      const close = inner + /^[ \t]*/.exec(source.slice(inner))![0].length;
      if (source[close] === (group === "|" ? "|" : ")")) end = close + 1;
    }
  }
  if (!hasAtom && end === body) return undefined;
  return end + (SCRIPTS.exec(source.slice(end))?.[0].length ?? 0);
}

function normalizeUnicode(tex: string): string {
  const superscripts = SUPERSCRIPTS + SUPERSCRIPT_LETTERS;
  return tex.replace(ACCENTED_LETTER, (_, letter: string, accents: string) =>
    [...accents].reduce((base, accent) => `\\${ACCENT_COMMANDS[accent]}{${base}}`, letter))
    .replace(UNICODE_SUPERSCRIPTS, value =>
      `^{${[...value].map(char => `${SCRIPT_VALUES}Ttni`[superscripts.indexOf(char)]).join("")}}`)
    .replace(UNICODE_SUBSCRIPTS, value =>
      `_{${[...value].map(char => `${SCRIPT_VALUES}aehijklmnoprstuvx`[SUBSCRIPTS.indexOf(char)]).join("")}}`)
    .replace(/[′″‴]/g, prime => "'".repeat("′″‴".indexOf(prime) + 1));
}

export function normalizeMathNotation(tex: string): string {
  let output = "", end = 0;
  for (const match of tex.matchAll(/\\(?:text(?:normal|rm|sf|tt|bf|it)?|mbox|hbox)[ \t]*(?=\{)/g)) {
    if (match.index < end || isEscaped(tex, match.index)) continue;
    const close = mathArgumentEnd(tex, match.index + match[0].length);
    if (close === undefined) continue;
    output += normalizeUnicode(tex.slice(end, match.index)) + tex.slice(match.index, close);
    end = close;
  }
  return output + normalizeUnicode(tex.slice(end));
}

function normalizeBareText(text: string): string {
  return normalizeMathNotation(text)
    .replace(/(\d+(?:\.\d+)?|\.\d+)[eE]([+-]?\d+)(?!\d)/g, "$1\\times 10^{$2}")
    .replace(/([_^])([+-]?\d+|[A-Za-z][A-Za-z0-9]+)(?![\w{])/g, "$1{$2}")
    .replace(/\b[a-z][a-z0-9]+(?=[_^]|[ \t]*[=<>≤≥≈≠])/g, name => `\\mathrm{${name}}`)
    .replace(FUNCTIONS, (_, name: string) =>
      /^(?:sin|cos|tan|arcsin|arccos|arctan|log|ln|exp)$/.test(name) ? `\\${name}` : `\\operatorname{${name}}`)
    .replace(/√[ \t]*(\([^()]*\)|[A-Za-z\u0370-\u03ff\u1f00-\u1fff\d.]+(?:[_^]\{[^{}]+\})?)/g, "\\sqrt{$1}")
    .replace(/°/g, "^{\\circ}")
    .replace(/(\d)[ \t]+(mrad|rad|deg|ms|px|Hz|km\/h|m\/s|mm|cm|km|m|s)(?![\w/])/g, "$1\\,\\mathrm{$2}")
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
    const implicitProduct = SCRIPT_END.test(source[end - 1] ?? "") && COEFFICIENT_VARIABLE.test(rest);
    if (!operator && !implicitProduct) return end;
    const next = termEnd(source, end + (operator?.[0].length ?? 0), depth);
    if (next === undefined) return undefined;
    end = next;
  }
  return undefined;
}

function readBareMath(source: string, start: number): InlineMathToken | undefined {
  if (start > 0 && BARE_PRECEDING.test(source[start - 1]!)) return undefined;
  if (start >= 2 && /\d/.test(source[start - 2]!) && DIGIT_GROUP.test(source.slice(start - 1, start + 4))) return undefined;
  const candidate = source.slice(start, start + MAX_INLINE_MATH_LENGTH + 1);
  const length = expressionEnd(candidate, 0);
  if (length === undefined || length > MAX_INLINE_MATH_LENGTH) return undefined;
  const raw = candidate.slice(0, length);
  const tail = source.slice(start + length);
  if (INVALID_TAIL.test(tail) || (/\d$/.test(raw) && DIGIT_GROUP.test(tail)) || NUMERIC_RATIO.test(raw)) return undefined;
  if (ASCII_IDENTIFIER.test(raw) || COMPOUND_IDENTIFIER.test(raw)) return undefined;
  const relativePath = /^[\p{L}\p{Nd}_.@+~-]+(?:\/[\p{L}\p{Nd}_.@+~-]+)+$/u.test(raw) &&
    /[\p{L}\p{Nd}_]{2,}/u.test(raw);
  if ((isPathLike(raw) || relativePath) && !RELATION_SIGNAL.test(raw)) return undefined;
  const words = ASCII_WORD_RELATION.exec(raw);
  if (words && words[1]!.length > 1 && words[2]!.length > 1 && !/^[A-Z]+[ \t]*=[ \t]*[A-Z]+$/.test(raw)) return undefined;
  if (!SIGNAL.test(raw) && !DISTINCT_MATH.test(raw) && !SIMPLE_ARITHMETIC.test(raw)) return undefined;
  return { type: "mathInline", raw, text: normalizeBareExpression(raw) };
}

function readMultiplicationEquation(source: string, start: number): InlineMathToken | undefined {
  if (!INFIX_STAR.test(source.slice(start, start + MAX_INLINE_MATH_LENGTH))) return undefined;
  const math = readBareMath(source, start);
  return math && RELATION_SIGNAL.test(math.raw) && INFIX_STAR.test(math.raw) ? math : undefined;
}

function splitBareMath(token: Tokens.Text): Token[] | undefined {
  const source = token.raw;
  if (!SIGNAL.test(source) && !DISTINCT_MATH.test(source) && !/[ \t][+*/−-][ \t]/.test(source)) return undefined;

  const result: Token[] = [];
  let end = 0;
  const candidates = [...source.matchAll(BARE_START), ...source.matchAll(BARE_COMMAND)]
    .sort((a, b) => a.index - b.index);
  for (const match of candidates) {
    const start = match.index;
    if (start < end || isEscaped(source, start)) continue;
    const math = readBareMath(source, start);
    if (!math) continue;
    const literal = source.slice(end, start);
    if (literal) result.push({ type: "text", raw: literal, text: literal });
    result.push(math);
    end = start + math.raw.length;
  }
  if (!result.length) return undefined;
  const tail = source.slice(end);
  if (tail) result.push({ type: "text", raw: tail, text: tail });
  return result;
}

function literalText(token: Token | undefined): token is Tokens.Text {
  return token?.type === "text" && !(token as Tokens.Text).escaped && token.raw === token.text && !token.tokens;
}

function formatPlotAxis(axis: string): string {
  const [name, subscript] = axis.replace(/^\x60|\x60$/g, "").split("_");
  const symbol = (value: string) => /^[A-Za-z]{2}[A-Za-z0-9]*$/.test(value) ? `\\mathrm{${value}}` : value;
  return symbol(name!) + (subscript ? `_{${symbol(subscript)}}` : "");
}

function recognizePlotComparison(tokens: Token[], index: number, first: Tokens.Text): boolean {
  if (!PLOT_START.test(first.raw)) return false;
  let source = first.raw;
  // 两个行内代码轴最多引入四个相邻 token，遇到其他 Markdown 节点即停止。
  for (const token of tokens.slice(index + 1, index + 5)) {
    if (token.type !== "codespan" && !literalText(token)) break;
    source += token.raw;
  }
  const match = PLOT_COMPARISON.exec(source);
  if (!match || match.index >= first.raw.length || isEscaped(source, match.index)) return false;
  const [phrase, cue, left, connector, right] = match;
  const start = match.index + cue!.length;
  const end = match.index + phrase.length;
  if (NEXT_OPERATOR.test(source.slice(end))) return false;
  let last = index;
  let through = first.raw.length;
  while (through < end) through += tokens[++last]!.raw.length;
  if (through !== end && !literalText(tokens[last])) return false;

  const before = source.slice(0, start);
  const after = source.slice(end, through);
  const math: InlineMathToken = {
    type: "mathInline",
    raw: source.slice(start, end),
    text: `${formatPlotAxis(left!)}\\;\\text{${connector!}}\\;${formatPlotAxis(right!)}`,
  };
  const replacement: Token[] = [{ type: "text", raw: before, text: before }, math];
  if (after) replacement.push({ type: "text", raw: after, text: after });
  tokens.splice(index, last - index + 1, ...replacement);
  return true;
}

/** 只在 Markdown 已分出的正文中识别裸公式，保留代码和链接的字面内容。 */
export function recognizeBareMath(tokens: Token[]): Token[] {
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === "link" || token.type === "image") continue;
    if (token.type === "codespan") {
      // 代码样式中只恢复含明确数学记号且完整闭合的等式。
      const source = (token as Tokens.Codespan).text;
      if (token.raw.includes("\n") || !RELATION_SIGNAL.test(source) || !DISTINCT_MATH.test(source)) continue;
      const math = readBareMath(source, 0);
      if (math?.raw === source) tokens[index] = { ...math, raw: token.raw };
    } else if (token.type === "list") {
      for (const item of (token as Tokens.List).items) recognizeBareMath(item.tokens);
    } else if (token.type === "table") {
      const table = token as Tokens.Table;
      for (const row of [table.header, ...table.rows]) for (const cell of row) recognizeBareMath(cell.tokens);
    } else if ((token as Tokens.Generic).tokens) {
      recognizeBareMath((token as Tokens.Generic).tokens!);
    } else if (literalText(token)) {
      const previous = tokens[index - 1];
      const next = tokens[index + 1];
      if (previous?.type === "escape" && previous.raw === "\\$" && next?.type === "escape" && next.raw === "\\$") continue;
      if (recognizePlotComparison(tokens, index, token)) {
        index--;
        continue;
      }
      const split = splitBareMath(token);
      if (!split) continue;
      tokens.splice(index, 1, ...split);
      index += split.length - 1;
    }
  }
  return tokens;
}

/** 为 GFM 保留公式内部的竖线，同时给裸公式保留表头要求的分隔符。 */
export function protectMathTablePipes(line: string, columnCount = Infinity): string {
  if (!line.includes("|")) return line;
  const row = line.trim().replace(/^\|/, "");
  const separators = [...row.matchAll(/\|/g)]
    .filter(({ index }) => index !== row.length - 1 && !isEscaped(row, index)).length;
  let available = separators - (columnCount - 1);
  const boundary = new RegExp(String.raw`\x60+|\$+|\\[([]|${BARE_START.source}|${BARE_COMMAND.source}`, "g");
  const spans: Array<{ at: number; raw: string; explicit: boolean; pipes: number }> = [];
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
    const explicit = marker[0] === "$" || marker === "\\(" || marker === "\\[";
    const math = explicit ? readInlineMath(line.slice(at)) : readBareMath(line, at);
    if (!math || !math.raw.includes("|")) continue;
    const pipes = [...math.raw.matchAll(/\|/g)].filter(({ index }) => !isEscaped(math.raw, index)).length;
    if (pipes === 0) continue;
    spans.push({ at, raw: math.raw, explicit, pipes });
    if (explicit) available -= pipes;
    boundary.lastIndex = at + math.raw.length;
  }
  let sourceStart = 0, result = "";
  for (const { at, raw, explicit, pipes } of spans) {
    if (!explicit && pipes > available) continue;
    if (!explicit) available -= pipes;
    result += line.slice(sourceStart, at) + raw.replace(/\|/g, (pipe, offset: number) =>
      isEscaped(raw, offset) ? pipe : "\\|");
    sourceStart = at + raw.length;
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
