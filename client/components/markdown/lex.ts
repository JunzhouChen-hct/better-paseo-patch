/**
 * marked, configured once for the whole engine, and the per-block lexer.
 *
 * Each block is lexed on its own (`blocks.ts` splits the message first), and
 * the result is kept in an LRU keyed by the block's source: a finished block
 * of a streaming reply, or the same snippet in another message, is never
 * lexed twice. Pure module: no React.
 */
import { Lexer, type MarkedOptions, type Token, type TokenizerThis } from "../../vendor/marked";
import { perfCount, perfOn } from "../../debug/perf";
import { insightStart, insightTokenizer } from "./insight";
import { codexBlockStart, codexBlockTokenizer, codexInlineStart, codexInlineTokenizer } from "./codex";
import { inlineMathStart, inlineMathTokenizer, isEscaped, protectMathTablePipes, recognizeBareMath } from "./inline-math-token";

/**
 * Display math stays together while streaming, including before the closing
 * delimiter has arrived.
 */
export interface MathToken {
  type: "math";
  raw: string;
  text: string;
  closed: boolean;
}

const MATH_ENVIRONMENT = String.raw`(?:equation|align|alignat|gather|multline|flalign|displaymath|[pbBvV]?matrix|smallmatrix|dcases|d?rcases)\*?|aligned(?:at)?|gathered|split|cases|array|CD|prooftree|empheq|numcases|subnumcases`;
const MATH_OPEN = String.raw`(?:\$\$|\\\[(?=[ \t]*(?:\n|$)|[^\n]*\\\])|\\begin\{(${MATH_ENVIRONMENT})\})`;
const MATH_OPEN_RE = new RegExp(String.raw`^ {0,3}${MATH_OPEN}`);
const MATH_START_RE = new RegExp(String.raw`\n {0,3}${MATH_OPEN}`);
const PARAGRAPH_BOUNDARY = /\n(?:[ \t]*\n|(?= {0,3}(?:#{1,6}[ \t]|[-+*][ \t]|\d+[.)][ \t]|>|\x60{3,}|~{3,})))/;

function mathTokenizer(src: string): MathToken | undefined {
  const open = MATH_OPEN_RE.exec(src);
  if (!open) return undefined;
  const start = open[0].length;
  const environment = open[1];
  const closer = environment ? `\\end{${environment}}` : open[0].endsWith("$$") ? "$$" : "\\]";
  let at = src.indexOf(closer, start);
  while (at >= 0 && isEscaped(src, at)) at = src.indexOf(closer, at + closer.length);
  if (at >= 0) {
    const end = at + closer.length;
    const whitespace = /^[ \t]*(?:\n+|$)/.exec(src.slice(end))?.[0] ?? "";
    return {
      type: "math", raw: src.slice(0, end) + whitespace,
      text: (environment ? src.slice(0, end) : src.slice(start, at)).trim(), closed: true,
    };
  }
  // 开始符缺少配对时，后面的 Markdown 块继续单独解析。
  const boundary = PARAGRAPH_BOUNDARY.exec(src.slice(start));
  const end = boundary ? start + boundary.index : src.length;
  return { type: "math", raw: src.slice(0, end), text: src.slice(start, end).trim(), closed: false };
}

/** Where a math block could interrupt a paragraph, so the paragraph stops there. */
function mathStart(src: string): number | undefined {
  const match = MATH_START_RE.exec(src);
  if (match === null) return undefined;
  return match.index + 1;
}

const BARE_URL_START = /^(?:(?:https?|ftp):\/\/|www\.)/i;

/**
 * CJK and full-width punctuation: dashes, curly quotes, the ellipsis, the CJK
 * symbols block (、。「」…) and the full-width forms (，：；！？（）…).
 * A URL never contains these unencoded, but a Chinese sentence puts one right
 * after a URL without a space.
 */
const WIDE_PUNCTUATION = /[\u2014\u2018-\u201f\u2026\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;

/**
 * A bare URL that stops at CJK punctuation. GFM's extended autolink runs to
 * the next space or `<`, so in `打开 http://a.io/x，然后看。` the link would take
 * `，然后看。` too. Only the URL is cut: the rest goes back to the lexer, so its
 * markdown still renders. CJK letters are left in the URL (`/wiki/中文`).
 */
function bareUrlTokenizer(this: TokenizerThis, src: string): Token | undefined {
  if (this.lexer.state.inLink || !BARE_URL_START.test(src)) return undefined;
  const stop = src.search(WIDE_PUNCTUATION);
  if (stop < 0) return undefined;
  return this.lexer.options.tokenizer?.url(src.slice(0, stop)) ?? undefined;
}

/**
 * The options every lexer in the engine uses. Extensions are given in the
 * shape `marked.use` would build, so no global marked instance is touched.
 */
export const LEXER_OPTIONS: MarkedOptions = {
  gfm: true,
  extensions: {
    renderers: {},
    childTokens: {},
    block: [mathTokenizer as never, insightTokenizer, codexBlockTokenizer as never],
    inline: [bareUrlTokenizer as never, codexInlineTokenizer as never],
    startBlock: [mathStart, insightStart, codexBlockStart],
    startInline: [codexInlineStart],
  },
};

const LITERAL_OPTIONS: MarkedOptions = {
  ...LEXER_OPTIONS,
  extensions: {
    renderers: {}, childTokens: {},
    block: [mathTokenizer as never, insightTokenizer],
    inline: [bareUrlTokenizer as never],
    startBlock: [mathStart, insightStart],
    startInline: [],
  },
};

function withMathTables(options: MarkedOptions): MarkedOptions {
  // Marked initializes its default tokenizer on the options on construction.
  const tokenizer = new Lexer(options).options.tokenizer!;
  const markedTable = tokenizer.table;
  tokenizer.table = function (src) {
    const candidate = this.rules.block.table.exec(src);
    if (!candidate || !this.rules.other.tableDelimiter.test(candidate[2]!)) return undefined;
    const raw = candidate[0];
    const columns = candidate[2]!.trim().replace(/^\||\|$/g, "").split("|").length;
    const protectedSource = raw.split("\n").map((line, index) =>
      index === 1 ? line : protectMathTablePipes(line, columns)).join("\n");
    if (protectedSource !== raw) {
      const table = markedTable.call(this, protectedSource);
      if (table) {
        // The lexer advances by raw.length. Copy and selection use this source too.
        table.raw = raw;
        return table;
      }
    }
    return markedTable.call(this, src);
  };
  return options;
}

function mathOptions(base: MarkedOptions): MarkedOptions {
  const extensions = base.extensions!;
  return withMathTables({
    ...base,
    extensions: {
      ...extensions,
      inline: [inlineMathTokenizer, ...extensions.inline!],
      startInline: [inlineMathStart, ...extensions.startInline!],
    },
  });
}

const MATH_LEXER_OPTIONS = mathOptions(LEXER_OPTIONS);
const LITERAL_MATH_OPTIONS = mathOptions(LITERAL_OPTIONS);

/** Block-level tokens only: what the splitter needs, without inline work. */
export function lexBlockTokens(markdown: string, codex = true): Token[] {
  return new Lexer(codex ? LEXER_OPTIONS : LITERAL_OPTIONS).blockTokens(markdown);
}

const LRU_LIMIT = 500;
const lru = new Map<string, Token[]>();

/**
 * Streaming tails, kept apart from the LRU. Each chunk makes a new tail that
 * is never drawn again, so in the LRU they would push out finished blocks and
 * hold hundreds of partial copies of the same paragraph (about 2.5 MB after
 * `markdown-long`). A few slots cover the replies streaming at once and the
 * probe's second read of the same tail.
 */
const TAIL_LIMIT = 8;
const tails = new Map<string, Token[]>();

/**
 * The full token tree (block and inline) of one block's source. Callers must
 * treat the result as read-only: it is shared by every block with this
 * source. `open` marks the tail of a reply that is still streaming.
 */
export function lexBlock(raw: string, open = false, codex = true, inlineMath = false): Token[] {
  const key = `${codex ? "1" : "0"}${inlineMath ? "m" : "p"}:${raw}`;
  const options = codex
    ? inlineMath ? MATH_LEXER_OPTIONS : LEXER_OPTIONS
    : inlineMath ? LITERAL_MATH_OPTIONS : LITERAL_OPTIONS;
  const hit = lru.get(key);
  if (hit !== undefined) {
    // Re-inserting moves the key to the young end of the insertion order.
    lru.delete(key);
    lru.set(key, hit);
    return hit;
  }
  if (!open && perfOn()) perfCount("md.lexFinalMiss");
  if (open) {
    const tail = tails.get(key);
    if (tail !== undefined) return tail;
    const tokens: Token[] = Lexer.lex(raw, options);
    if (inlineMath) recognizeBareMath(tokens);
    tails.set(key, tokens);
    if (tails.size > TAIL_LIMIT) {
      const oldest = tails.keys().next().value;
      if (oldest !== undefined) tails.delete(oldest);
    }
    return tokens;
  }
  const tokens: Token[] = Lexer.lex(raw, options);
  if (inlineMath) recognizeBareMath(tokens);
  lru.set(key, tokens);
  while (lru.size > LRU_LIMIT) {
    const oldest = lru.keys().next().value;
    if (oldest === undefined) break;
    lru.delete(oldest);
  }
  return tokens;
}

/** The kind a reader sees for a block: its first token that is not blank space. */
export function blockKind(tokens: readonly Token[]): string {
  for (const token of tokens) {
    if (token.type !== "space" && token.type !== "def") return token.type;
  }
  return "empty";
}

const WARM_UP_SAMPLE =
  "# a\n\nb **c** *d* ~~e~~ `f` [g](https://h.io) www.i.io\n\n- j\n  - [x] k\n\n1. l\n\n> m\n\n" +
  "| n | o |\n| :- | -: |\n| 1 | 2 |\n\n```ts\nconst p = 1;\n```\n\n$$\nq\n$$\n";

/**
 * Runs the lexer once over every construct, outside any render. The first
 * lex in a fresh runtime compiles marked's expressions, which would otherwise
 * land on the first reply's commit. Nothing is cached.
 */
export function warmLexer(): void {
  Lexer.lex(WARM_UP_SAMPLE, LEXER_OPTIONS);
}

/** Test seam: the LRU's current size. */
export function lexCacheSize(): number {
  return lru.size;
}
