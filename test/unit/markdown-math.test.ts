import { describe, expect, it } from "vitest";
import type { Tokens } from "../../client/vendor/marked";
import { lexBlock } from "../../client/components/markdown/lex";
import { collectMathLabels, resolveMathReferences } from "../../client/components/markdown/inline-math-token";
import { normalizeQuantities } from "../../server/math/quantities";

const lex = (source: string) => lexBlock(source, false, true, true);

describe("公式 Markdown", () => {
  it.each([
    ["s_z = 1.001-1.006", "s_z = 1.001-1.006"],
    ["s_z = 2×3", "s_z = 2×3"],
    ["f(x_i) = x_i^2 + 2x_i + 1", "f(x_i) = x_i^{2} + 2x_i + 1"],
    ["σ_x ≥ 1.5e-3", String.raw`σ_x ≥ 1.5\times 10^{-3}`],
    ["x² + y² = z²", "x^{2} + y^{2} = z^{2}"],
    [String.raw`\frac{1}{2} + 1`, String.raw`\frac{1}{2} + 1`],
    [String.raw`\[a_i/b_i\]`, "a_i/b_i"],
  ])("识别完整的 %s", (raw, text) => {
    const [paragraph] = lex(`前文 ${raw}，后文。`) as Tokens.Paragraph[];
    expect(paragraph!.tokens).toContainEqual({ type: "mathInline", raw, text });
  });

  it.each([
    "价格 $2 和 $5", String.raw`转义 \$s_z\$`, "路径 /tmp/s_z.txt",
    "变量 a_b_c", "`s_z = 2×3`", "[s_z](https://example.test/s_z)",
  ])("保留正文 %s", (source) => {
    const [paragraph] = lex(source) as Tokens.Paragraph[];
    expect(paragraph!.tokens.every(token => token.type !== "mathInline")).toBe(true);
  });

  it("在闭合符同一行保留标点和正文", () => {
    const [formula, prose, , heading, , list] = lex("$$x^2$$。继续写。\n\n## 标题\n\n- 列表");
    expect(formula).toMatchObject({ type: "math", raw: "$$x^2$$", text: "x^2", closed: true });
    expect(prose).toMatchObject({ type: "paragraph", text: "。继续写。" });
    expect(heading?.type).toBe("heading");
    expect(list?.type).toBe("list");
  });

  it("公式缺少闭合符时保留后续标题", () => {
    const [formula, , heading] = lex("$$\nx^2\n\n# 标题");
    expect(formula).toMatchObject({ type: "math", raw: "$$\nx^2", closed: false });
    expect(heading?.type).toBe("heading");
  });

  it("保留表格公式中的竖线及后续列", () => {
    const [table] = lex("| 第一列 | 第二列 | 第三列 |\n|---|---|---|\n| $a|b$ | 数值 |") as Tokens.Table[];
    expect(table!.rows[0]!.map(cell => cell.text)).toEqual(["$a|b$", "数值", ""]);
    expect(table!.rows[0]![0]!.tokens[0]).toMatchObject({ type: "mathInline", text: "a|b" });
  });

  it("从独立环境和公式框读取显式编号，忽略普通代码中的标签", () => {
    const source = [String.raw`\begin{align} x &= 1\tag{7}\label{eq:x}\end{align}`, "",
      "```latex-math", String.raw`y=2\tag{8}\label{eq:y}`, "```", "",
      "```tex", String.raw`y=3\tag{9}\label{eq:code}`, "```"].join("\n");
    const labels = collectMathLabels(lex(source));
    expect(resolveMathReferences(String.raw`\eqref{eq:x},\ref{eq:y},\ref{eq:code}`, labels))
      .toBe(String.raw`\text{(7)},\text{8},\ref{eq:code}`);
  });

  it("排版数字、单位及其范围，保留 physics 宏和相邻分组", () => {
    expect(normalizeQuantities(String.raw`\SI{9.81}{m/s^{2}}{x} + \qty(y)`))
      .toBe(String.raw`9.81\,\mathrm{m/s^{2}}{x} + \qty(y)`);
    expect(normalizeQuantities(String.raw`\qtyrange{1.2(3)e-2}{3}{\kilo\meter\per\hour}`))
      .toBe(String.raw`1.2(3)\times 10^{-2}\,\text{to}\,3\,\mathrm{km/h}`);
  });
});
