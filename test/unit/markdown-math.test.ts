import { describe, expect, it } from "vitest";
import type { Tokens } from "../../client/vendor/marked";
import { lexBlock } from "../../client/components/markdown/lex";
import { collectMathLabels, normalizeMathNotation, resolveMathReferences } from "../../client/components/markdown/inline-math-token";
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
    ["`ω_c = R·(0,0,ψ̇)ᵀ`", String.raw`ω_c = R·(0,0,\dot{ψ})^{T}`],
    ["`roll = roll_0 + k·a_y`", String.raw`\mathrm{roll} = \mathrm{roll}_{0} + k·a_y`],
    ["n = R·(0,0,1)ᵀ", "n = R·(0,0,1)^{T}"],
    ["a_y ≈ v·ψ̇", String.raw`a_y ≈ v·\dot{ψ}`],
    ["δ=0.5°=8.7 mrad", String.raw`δ=0.5^{\circ}=8.7\,\mathrm{mrad}`],
    ["T_cam = T_imu", "T_{cam} = T_{imu}"],
    ["sin(θ) = 0", String.raw`\sin(θ) = 0`],
    ["x′ = Rᵀx + t", "x' = R^{T}x + t"],
    ["x = a*b*c", String.raw`x = a\times b\times c`],
    ["$$x^2+y^2=z^2$$", "x^2+y^2=z^2"],
    ["$x^2 +\ny^2$", "x^2 +\ny^2"],
    ["\\(x^2 +\ny^2\\)", "x^2 +\ny^2"],
    ["$2 / 3$", "2 / 3"],
    ["x = 2 / 3", "x = 2 / 3"],
  ])("识别完整的 %s", (raw, text) => {
    const [paragraph] = lex(`前文 ${raw}，后文。`) as Tokens.Paragraph[];
    expect(paragraph!.tokens).toContainEqual({ type: "mathInline", raw, text });
  });

  it.each([
    "价格 $2 和 $5", String.raw`转义 \$s_z\$`, "路径 /tmp/s_z.txt",
    "变量 a_b_c", "字段 a_y 和 roll_est", "查 src/a_y", "`x = a*b*c`",
    "`roll_est` vs `a_y`", "[s_z](https://example.test/s_z)",
    "比对 `roll_est` vs `a_y`", "`画 roll_est vs a_y`", "Plot input.csv vs output.csv",
    "重编已到 12,315 / 17,063 个动作，目前没有新的编译错误。",
    "重编进度接近 14,000 / 17,063，当前在处理 PNC 相关消息依赖。",
    "进度 12 / 17，统计 10 / 20。",
  ])("保留正文 %s", (source) => {
    const [paragraph] = lex(source) as Tokens.Paragraph[];
    expect(paragraph!.tokens.every(token => token.type !== "mathInline")).toBe(true);
  });

  it.each([
    ["画 ", "`roll_est` vs `a_y`", "vs"],
    ["先画出 ", "roll_est vs a_y", "vs"],
    ["Plot ", "roll_est versus `a_y`", "versus"],
    ["绘制 ", "`roll_est` 对 a_y", "对"],
  ])("按绘图语境识别 %s%s 并保留原文", (prefix, axes, connector) => {
    const original = prefix + axes + "（按直道和弯道分组）。";
    const [paragraph] = lex(original) as Tokens.Paragraph[];
    expect(paragraph!.tokens).toContainEqual({
      type: "mathInline", raw: axes,
      text: String.raw`\mathrm{roll}_{\mathrm{est}}\;\text{${connector}}\;a_{y}`,
    });
    expect(paragraph!.tokens.map(token => token.raw).join("")).toBe(original);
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

  it("保护有关系符的裸绝对值，同时保留同表的普通分隔符", () => {
    const [table] = lex("| 公式 | 描述 |\n|---|---|\n| x = |a_y| | 横向 |\n| x = 1 | 普通列 |") as Tokens.Table[];
    expect(table!.rows.map(row => row.map(cell => cell.text))).toEqual([
      ["x = |a_y|", "横向"], ["x = 1", "普通列"],
    ]);
    expect(table!.rows[0]![0]!.tokens[0]).toMatchObject({ type: "mathInline", text: "x = |a_y|" });
    const [plain] = lex("| A | B | C |\n|---|---|---|\n| x = | a_y | 横向 |") as Tokens.Table[];
    expect(plain!.rows[0]!.map(cell => cell.text)).toEqual(["x =", "a_y", "横向"]);
  });

  it("转换公式中的 Unicode 记号并保留 TeX 的正文参数", () => {
    expect(normalizeMathNotation(String.raw`Rᵀ + \psi̇ + ωₓ + \text{m²}`))
      .toBe(String.raw`R^{T} + \dot{\psi} + ω_{x} + \text{m²}`);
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
