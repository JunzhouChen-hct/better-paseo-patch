const UNIT_SYMBOLS: Readonly<Record<string, string>> = {
  meter: "m", metre: "m", gram: "g", kilogram: "kg", second: "s", ampere: "A",
  kelvin: "K", mole: "mol", candela: "cd", hertz: "Hz", newton: "N", pascal: "Pa",
  joule: "J", watt: "W", volt: "V", coulomb: "C", farad: "F", ohm: String.raw`\Omega`,
  siemens: "S", weber: "Wb", tesla: "T", henry: "H", lumen: "lm", lux: "lx",
  becquerel: "Bq", gray: "Gy", sievert: "Sv", katal: "kat", radian: "rad", steradian: "sr",
  litre: "L", liter: "L", minute: "min", hour: "h", day: "d", tonne: "t", bar: "bar",
  electronvolt: "eV", dalton: "Da", byte: "B", bit: "bit", percent: String.raw`\%`,
  degree: "{}^{\\circ}", celsius: "{}^{\\circ}C", degreeCelsius: "{}^{\\circ}C",
  arcminute: "{}^{\\prime}", arcsecond: "{}^{\\prime\\prime}",
};

const UNIT_PREFIXES: Readonly<Record<string, string>> = {
  quecto: "q", ronto: "r", yocto: "y", zepto: "z", atto: "a", femto: "f", pico: "p", nano: "n",
  micro: String.raw`\mu `, milli: "m", centi: "c", deci: "d", deca: "da", deka: "da", hecto: "h",
  kilo: "k", mega: "M", giga: "G", tera: "T", peta: "P", exa: "E", zetta: "Z", yotta: "Y",
  ronna: "R", quetta: "Q", kibi: "Ki", mebi: "Mi", gibi: "Gi", tebi: "Ti",
};

function units(source: string): string | undefined {
  const parts = source.trim().match(/\\(?:[a-z]+|%)|[0-9A-Za-zµμΩ%°]+|\^(?:[+-]?\d+|\{[+-]?\d+\})|\s+|[/.*·-]|./gi) ?? [];
  let result = "", prefix = "", power = "";
  for (const part of parts) {
    const command = part.startsWith("\\") ? part.slice(1) : "";
    if (command === "per" || part.trim() === "/") {
      if (!result || power || prefix || result.endsWith("/")) return undefined;
      result = result.replace(/\\,$/, "") + "/";
      continue;
    }
    if (command === "square" || command === "cubic") {
      if (power || prefix) return undefined;
      power = command === "square" ? "2" : "3";
      continue;
    }
    if (command === "squared" || command === "cubed" || /^\^/.test(part)) {
      if (!result || power || prefix || result.endsWith("/")) return undefined;
      const exponent = command === "squared" ? "2" : command === "cubed" ? "3" : part.slice(1).replace(/[{}]/g, "");
      if (!/^[+-]?\d+$/.test(exponent)) return undefined;
      result = result.replace(/\\,$/, "") + `^{${exponent}}`;
      continue;
    }
    if (Object.hasOwn(UNIT_PREFIXES, command)) {
      if (prefix) return undefined;
      prefix = UNIT_PREFIXES[command]!;
      continue;
    }
    if (/^[\s.*·-]+$/.test(part)) {
      if (result && !result.endsWith("/") && !result.endsWith("\\,")) result += "\\,";
      continue;
    }
    const symbol = Object.hasOwn(UNIT_SYMBOLS, command) ? UNIT_SYMBOLS[command]
      : command === "%" ? String.raw`\%`
        : /^[A-Za-zµμΩ%°]+\d*$/.test(part) ? part.replace(/%/g, "\\%").replace(/°/g, "{}^{\\circ}") : undefined;
    if (!symbol) return undefined;
    if (result && !result.endsWith("/") && !result.endsWith("\\,")) result += "\\,";
    result += prefix + symbol + (power ? `^{${power}}` : "");
    prefix = "";
    power = "";
  }
  return result && !prefix && !power && !result.endsWith("/") ? `\\mathrm{${result}}` : undefined;
}

function number(source: string): string | undefined {
  const match = /^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))(?:\((\d+)\))?(?:[eE]([+-]?\d+))?$/.exec(source.trim());
  if (!match) return undefined;
  const [, mantissa, uncertainty, exponent] = match;
  const value = mantissa!.replace(",", "{,}") + (uncertainty ? `(${uncertainty})` : "");
  return exponent ? `${value}\\times 10^{${exponent}}` : value;
}

/** 转换常用 SI 数值和单位写法，交给离线 MathJax 排版。 */
export function normalizeQuantities(tex: string): string {
  let result = "", end = 0;
  for (const match of tex.matchAll(/\\\\|\\(SIrange|qtyrange|numrange|SI|qty|num|si|unit)(?![A-Za-z])/g)) {
    const command = match[1];
    if (!command || match.index < end) continue;
    const args = tex.slice(match.index + match[0].length);
    const first = quantityArgument(args);
    if (!first) continue;
    let consumed = first[0].length;
    let value = command === "si" || command === "unit" ? units(first[1]!) : number(first[1]!);
    if (!value) continue;
    if (command.endsWith("range")) {
      const second = quantityArgument(args.slice(consumed));
      const right = second && number(second[1]!);
      if (!second || !right) continue;
      value += `\\,\\text{to}\\,${right}`;
      consumed += second[0].length;
    }
    if (command.startsWith("SI") || command.startsWith("qty")) {
      const unit = quantityArgument(args.slice(consumed));
      const symbol = unit && units(unit[1]!);
      if (!unit || !symbol) continue;
      value += `\\,${symbol}`;
      consumed += unit[0].length;
    }
    result += tex.slice(end, match.index) + value;
    end = match.index + match[0].length + consumed;
  }
  return result + tex.slice(end);
}

function quantityArgument(source: string) {
  return /^\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(source);
}
