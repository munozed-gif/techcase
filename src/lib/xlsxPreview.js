/**
 * Read-only HTML view of an .xlsx file (the customer's hours report): its visible sheets as tables, with merged cells,
 * column widths, number / date formats, and the formulas the file carries without a stored result (a filled template
 * is recalculated by Excel on open) worked out here: SUM, SUMIF, IFERROR, INDEX, MATCH, COUNT, COUNTA, AVERAGE, MIN,
 * MAX over cells, ranges and table columns (Tabla1[Horas]). Anything else shows the value stored in the file.
 */

const colNum = s => s.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = n => { let s = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const parseRef = r => { const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(r); return m ? { c: colNum(m[1]), r: Number(m[2]) } : null; };

async function readTables(zip) {
  const tables = {};
  for (const p of Object.keys(zip.files).filter(f => /^xl\/tables\/[^/]+\.xml$/.test(f))) {
    const x = await zip.file(p).async("string");
    const name = /<table\b[^>]*\bname="([^"]+)"/.exec(x)?.[1] ?? /<table\b[^>]*\bdisplayName="([^"]+)"/.exec(x)?.[1];
    const display = /<table\b[^>]*\bdisplayName="([^"]+)"/.exec(x)?.[1];
    const ref = /<table\b[^>]*\bref="([^"]+)"/.exec(x)?.[1];
    const headerRows = Number(/<table\b[^>]*\bheaderRowCount="(\d+)"/.exec(x)?.[1] ?? 1);
    const totalRows = Number(/<table\b[^>]*\btotalsRowCount="(\d+)"/.exec(x)?.[1] ?? 0);
    const cols = [...x.matchAll(/<tableColumn\b[^>]*\bname="([^"]*)"/g)].map(m => m[1].replace(/&amp;/g, "&").replace(/_x000a_/g, "\n"));
    if (!ref) continue;
    const [a, b] = ref.split(":").map(parseRef);
    tables[(display || name).toLowerCase()] = tables[(name || display).toLowerCase()] = { a, b, headerRows, totalRows, cols, path: p };
  }
  // Each table belongs to the sheet that lists it in its relationships.
  const owner = {};
  for (const p of Object.keys(zip.files).filter(f => /^xl\/worksheets\/_rels\/[^/]+\.rels$/.test(f))) {
    const x = await zip.file(p).async("string");
    const sheetFile = p.replace("_rels/", "").replace(/\.rels$/, "");
    for (const m of x.matchAll(/Target="([^"]*tables\/[^"]+)"/g)) owner[`xl/tables/${m[1].split("/").pop()}`] = sheetFile;
  }
  return { tables, owner };
}

async function sheetFiles(zip) {
  const wb = await zip.file("xl/workbook.xml")?.async("string") ?? "";
  const rels = await zip.file("xl/_rels/workbook.xml.rels")?.async("string") ?? "";
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1]; const t = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && t) target[id] = t.startsWith("/") ? t.slice(1) : `xl/${t}`;
  }
  const out = {};
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = /\bname="([^"]+)"/.exec(m[0])?.[1]?.replace(/&amp;/g, "&"); const rid = /\br:id="([^"]+)"/.exec(m[0])?.[1];
    if (name && rid && target[rid]) out[target[rid]] = name;
  }
  return out;
}

function tokenize(src) {
  const toks = []; let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') { let j = i + 1, s = ""; for (; j < src.length; j++) { if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j++; continue; } break; } s += src[j]; } toks.push({ t: "str", v: s }); i = j + 1; continue; }
    // Sheet-qualified or plain reference / range / name / table reference / function.
    const m = /^(?:(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)(?![\w(])/.exec(src.slice(i));
    if (m) { toks.push({ t: "ref", sheet: (m[1] ?? m[2])?.replace(/''/g, "'") ?? null, v: m[3] }); i += m[0].length; continue; }
    const tm = /^([A-Za-z_][\w.]*)\[((?:\[[^\]]*\]|[^\]])*)\]/.exec(src.slice(i));
    if (tm) { toks.push({ t: "tref", table: tm[1], spec: tm[2] }); i += tm[0].length; continue; }
    const fm = /^([A-Za-z_][\w.]*)\s*\(/.exec(src.slice(i));
    if (fm) { toks.push({ t: "fn", v: fm[1].toUpperCase().replace(/^_XLFN\./, "") }); i += fm[0].length; continue; }
    const nm = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (nm) { toks.push({ t: "num", v: Number(nm[0]) }); i += nm[0].length; continue; }
    const bm = /^(TRUE|FALSE)\b/i.exec(src.slice(i));
    if (bm) { toks.push({ t: "num", v: bm[1].toUpperCase() === "TRUE" ? 1 : 0 }); i += bm[0].length; continue; }
    const op = /^(<>|<=|>=|[-+*/&=<>(),;:%^])/.exec(src.slice(i));
    if (op) { toks.push({ t: "op", v: op[1] === ";" ? "," : op[1] }); i += op[0].length; continue; }
    throw new Error(`token ${src.slice(i, i + 10)}`);
  }
  return toks;
}

/** Workbook model with a small formula evaluator. */
function makeModel(XLSX, wb, tables, sheetOfTable) {
  const cache = new Map();
  const val = (sheet, r, c, depth = 0) => {
    const key = `${sheet}!${r}:${c}`;
    if (cache.has(key)) return cache.get(key);
    cache.set(key, 0); // cycle guard
    const ws = wb.Sheets[sheet]; const cell = ws?.[`${colName(c)}${r}`];
    let v = cell ? cell.v ?? null : null;
    if (cell?.f && depth < 40) { try { const x = evalFormula(cell.f, sheet, depth + 1); if (x !== undefined) v = x; } catch { /* keep the stored value */ } }
    if (cell?.f && v == null) v = "";
    cache.set(key, v);
    return v;
  };
  const range = (sheet, a, b, depth) => { const out = []; for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push(val(sheet, r, c, depth)); return out; };
  const tableRange = (tname, spec, sheet0, depth, curRow) => {
    const t = tables[tname.toLowerCase()]; if (!t) throw new Error("table");
    const sheet = sheetOfTable[t.path] ?? sheet0;
    const first = t.a.r + t.headerRows, last = t.b.r - t.totalRows;
    let s = spec.trim(), thisRow = false;
    if (/^@|^\[#This Row\]\s*,/i.test(s)) { thisRow = true; s = s.replace(/^@|^\[#This Row\]\s*,\s*/i, ""); }
    s = s.replace(/^\[|\]$/g, "");
    const names = s.split(/\]\s*:\s*\[/);
    const ci = names.map(n => t.cols.findIndex(x => x.toLowerCase() === n.replace(/'(.)/g, "$1").toLowerCase()));
    if (ci.some(i => i < 0)) throw new Error("column");
    const c1 = t.a.c + Math.min(...ci), c2 = t.a.c + Math.max(...ci);
    if (thisRow) return range(sheet, { r: curRow, c: c1 }, { r: curRow, c: c2 }, depth);
    return last >= first ? range(sheet, { r: first, c: c1 }, { r: last, c: c2 }, depth) : [];
  };
  const num = x => (typeof x === "number" ? x : typeof x === "boolean" ? +x : x === "" || x == null ? 0 : Number.isFinite(Number(x)) ? Number(x) : NaN);
  const flat = a => (Array.isArray(a) ? a.flat(Infinity) : [a]);
  const matches = (v, crit) => {
    if (typeof crit === "number") return num(v) === crit;
    const m = /^(<>|<=|>=|=|<|>)?(.*)$/s.exec(String(crit ?? "")); const op = m[1] || "="; const rhs = m[2];
    const n = Number(rhs); const isNum = rhs !== "" && Number.isFinite(n);
    const l = isNum ? num(v) : String(v ?? "").toLowerCase(); const r = isNum ? n : rhs.toLowerCase();
    if (!isNum && op === "=" && /[*?]/.test(rhs)) return new RegExp(`^${rhs.toLowerCase().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(l);
    return op === "=" ? l === r : op === "<>" ? l !== r : op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r : l >= r;
  };
  const FN = {
    SUM: a => a.flatMap(flat).reduce((t, x) => t + (typeof x === "number" ? x : 0), 0),
    COUNT: a => a.flatMap(flat).filter(x => typeof x === "number").length,
    COUNTA: a => a.flatMap(flat).filter(x => x !== "" && x != null).length,
    AVERAGE: a => { const n = a.flatMap(flat).filter(x => typeof x === "number"); return n.length ? n.reduce((t, x) => t + x, 0) / n.length : 0; },
    MIN: a => Math.min(...a.flatMap(flat).filter(x => typeof x === "number")),
    MAX: a => Math.max(...a.flatMap(flat).filter(x => typeof x === "number")),
    ROUND: ([x, d]) => { const p = 10 ** num(d ?? 0); return Math.round(num(x) * p) / p; },
    SUMIF: ([rng, crit, sum]) => { const r = flat(rng), s = flat(sum ?? rng); return r.reduce((t, x, i) => t + (matches(x, Array.isArray(crit) ? crit[0] : crit) && typeof s[i] === "number" ? s[i] : 0), 0); },
    COUNTIF: ([rng, crit]) => flat(rng).filter(x => matches(x, crit)).length,
    SUMIFS: ([sum, ...rest]) => { const s = flat(sum); let t = 0; for (let i = 0; i < s.length; i++) { let ok = true; for (let k = 0; k < rest.length; k += 2) if (!matches(flat(rest[k])[i], rest[k + 1])) { ok = false; break; } if (ok && typeof s[i] === "number") t += s[i]; } return t; },
    MATCH: ([x, rng, type]) => { const r = flat(rng); const i = num(type ?? 1) === 0 ? r.findIndex(v => matches(v, typeof x === "number" ? x : `=${x}`)) : -1; if (i < 0) throw new Error("#N/A"); return i + 1; },
    INDEX: ([rng, i]) => { const r = flat(rng); const v = r[num(i) - 1]; if (v === undefined) throw new Error("#REF"); return v; },
    IF: ([c, a, b]) => (num(c) ? a : b ?? false),
    CONCATENATE: a => a.flatMap(flat).join(""), CONCAT: a => a.flatMap(flat).join(""),
    TEXT: ([x, f]) => XLSX.SSF.format(String(f), num(x)),
  };
  function evalFormula(f, sheet, depth, curRow) {
    const toks = tokenize(f); let p = 0;
    const peek = () => toks[p]; const next = () => toks[p++];
    const expr = () => cmp();
    const cmp = () => { let l = cat(); while (peek()?.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(peek().v)) { const o = next().v; const r = cat(); l = matches(l, typeof r === "number" ? (o === "=" ? r : `${o}${r}`) : `${o}${r ?? ""}`); } return l; };
    const cat = () => { let l = add(); while (peek()?.t === "op" && peek().v === "&") { next(); l = `${l ?? ""}${add() ?? ""}`; } return l; };
    const add = () => { let l = mul(); while (peek()?.t === "op" && (peek().v === "+" || peek().v === "-")) { const o = next().v; const r = mul(); l = o === "+" ? num(l) + num(r) : num(l) - num(r); } return l; };
    const mul = () => { let l = unary(); while (peek()?.t === "op" && (peek().v === "*" || peek().v === "/")) { const o = next().v; const r = unary(); l = o === "*" ? num(l) * num(r) : num(l) / num(r); } return l; };
    const unary = () => { if (peek()?.t === "op" && peek().v === "-") { next(); return -num(unary()); } if (peek()?.t === "op" && peek().v === "+") { next(); return unary(); } return prim(); };
    const prim = () => {
      const t = next(); if (!t) throw new Error("eof");
      if (t.t === "num" || t.t === "str") return t.v;
      if (t.t === "ref") {
        const sh = t.sheet ?? sheet; const [a, b] = t.v.split(":").map(parseRef);
        return b ? range(sh, a, b, depth) : val(sh, a.r, a.c, depth);
      }
      if (t.t === "tref") return tableRange(t.table, t.spec, sheet, depth, curRow);
      if (t.t === "op" && t.v === "(") { const v = expr(); next(); return v; }
      if (t.t === "fn") {
        const args = [];
        if (!(peek()?.t === "op" && peek().v === ")")) {
          for (;;) {
            if (t.v === "IFERROR" && args.length === 0) {
              const save = p; let depthP = 0;
              try { args.push(expr()); } catch { // skip to the next argument at this level
                p = save; for (; p < toks.length; p++) { const k = toks[p]; if (k.t === "fn" || (k.t === "op" && k.v === "(")) depthP++; else if (k.t === "op" && k.v === ")") { if (!depthP) break; depthP--; } else if (k.t === "op" && k.v === "," && !depthP) break; }
                args.push({ __err: true });
              }
            } else args.push(expr());
            if (peek()?.t === "op" && peek().v === ",") { next(); continue; }
            break;
          }
        }
        next(); // ")"
        if (t.v === "IFERROR") return args[0]?.__err || (typeof args[0] === "number" && !Number.isFinite(args[0])) ? args[1] ?? "" : args[0];
        const fn = FN[t.v]; if (!fn) throw new Error(`fn ${t.v}`);
        return fn(args);
      }
      throw new Error("syntax");
    };
    const v = expr();
    return Array.isArray(v) ? v[0] : v;
  }
  return { val, evalFormula };
}

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Visible sheets of the workbook: [{ name, html }]. */
export async function xlsxToHtmlSheets(buf) {
  const [{ default: JSZip }, xmod] = await Promise.all([import("jszip"), import("xlsx")]);
  const XLSX = xmod.SSF && xmod.utils ? xmod : xmod.default;
  const zip = await JSZip.loadAsync(buf);
  const wb = XLSX.read(buf, { type: "array", cellFormula: true, cellNF: true, cellStyles: true });
  const { tables, owner } = await readTables(zip);
  const files = await sheetFiles(zip);
  const sheetOfTable = Object.fromEntries(Object.entries(owner).map(([t, s]) => [t, files[s]]));
  const model = makeModel(XLSX, wb, tables, sheetOfTable);
  const tableHeaders = new Set(); const tableArea = new Map();
  for (const [p, t] of Object.entries(Object.fromEntries(Object.values(tables).map(t => [t.path, t])))) {
    const sh = sheetOfTable[p]; if (!sh) continue;
    for (let c = t.a.c; c <= t.b.c; c++) tableHeaders.add(`${sh}!${t.a.r}:${c}`);
    tableArea.set(sh, [...(tableArea.get(sh) ?? []), t]);
  }
  const meta = wb.Workbook?.Sheets ?? [];
  const out = [];
  wb.SheetNames.forEach((name, si) => {
    if (meta[si]?.Hidden) return;
    const ws = wb.Sheets[name]; if (!ws?.["!ref"]) return;
    const rng = XLSX.utils.decode_range(ws["!ref"]);
    const shown = (r, c) => {
      const cell = ws[`${colName(c + 1)}${r + 1}`]; if (!cell) return { text: "", type: null };
      let v = cell.f ? model.val(name, r + 1, c + 1) : cell.v;
      if (v === "" || v == null) return { text: "", type: null };
      if (typeof v === "number") {
        // Excel's built-in short date (14) follows the reader's locale: dd/mm/yyyy here.
        const z = cell.z === "m/d/yy" ? "dd/mm/yyyy" : cell.z && cell.z !== "General" ? cell.z : null;
        let text; try { text = z ? XLSX.SSF.format(z, v) : String(Math.round(v * 100) / 100); } catch { text = String(v); }
        return { text, type: "n" };
      }
      if (typeof v === "boolean") return { text: v ? "TRUE" : "FALSE", type: "s" };
      return { text: String(cell.f ? v : cell.w ?? v), type: "s" };
    };
    // Trim empty edges.
    let maxR = rng.s.r, maxC = rng.s.c, minC = rng.e.c, minR = rng.e.r;
    for (let r = rng.s.r; r <= rng.e.r; r++) for (let c = rng.s.c; c <= rng.e.c; c++) if (shown(r, c).text) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); minC = Math.min(minC, c); minR = Math.min(minR, r); }
    if (minC > maxC) return;
    const merges = ws["!merges"] ?? [];
    const covered = new Set(); const span = {};
    for (const m of merges) {
      if (m.s.r > maxR || m.s.c > maxC) continue;
      span[`${m.s.r}:${m.s.c}`] = { rs: Math.min(m.e.r, maxR) - m.s.r + 1, cs: Math.min(m.e.c, maxC) - m.s.c + 1 };
      for (let r = m.s.r; r <= Math.min(m.e.r, maxR); r++) for (let c = m.s.c; c <= Math.min(m.e.c, maxC); c++) if (r !== m.s.r || c !== m.s.c) covered.add(`${r}:${c}`);
    }
    const cols = ws["!cols"] ?? [];
    const widths = []; for (let c = minC; c <= maxC; c++) { const w = cols[c]?.wpx ?? (cols[c]?.wch ? cols[c].wch * 7 + 5 : 72); widths.push(Math.max(28, Math.min(Math.round(w * 1.3), 560))); }
    const tbls = tableArea.get(name) ?? [];
    const inTable = (r, c) => tbls.find(t => r + 1 >= t.a.r && r + 1 <= t.b.r && c + 1 >= t.a.c && c + 1 <= t.b.c);
    let html = `<table class="xp"><colgroup>${widths.map(w => `<col style="width:${w}px">`).join("")}</colgroup><tbody>`;
    for (let r = minR; r <= maxR; r++) {
      const cells = [];
      let rowTotal = false; for (let c = minC; c <= maxC; c++) if (/^total\b/i.test(shown(r, c).text)) rowTotal = true;
      for (let c = minC; c <= maxC; c++) {
        if (covered.has(`${r}:${c}`)) continue;
        const { text, type } = shown(r, c);
        const sp = span[`${r}:${c}`];
        const t = inTable(r, c);
        const cls = [type === "n" ? "n" : "", tableHeaders.has(`${name}!${r + 1}:${c + 1}`) ? "th" : "", t && !tableHeaders.has(`${name}!${r + 1}:${c + 1}`) ? "td" : "",
          /:$/.test(text) || rowTotal ? "b" : "", sp && sp.cs >= 3 && type !== "n" && text ? "h" : ""].filter(Boolean).join(" ");
        cells.push(`<td${sp ? `${sp.rs > 1 ? ` rowspan="${sp.rs}"` : ""}${sp.cs > 1 ? ` colspan="${sp.cs}"` : ""}` : ""}${cls ? ` class="${cls}"` : ""}>${esc(text)}</td>`);
      }
      html += `<tr>${cells.join("")}</tr>`;
    }
    html += "</tbody></table>";
    out.push({ name, html });
  });
  return out;
}
