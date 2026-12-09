// Hours report in the customer's own format: when a project has the customer's hours template attached (an .xlsx in
// the project's documents, e.g. "Reporte de horas Entaeh.xlsx"), the billable hours of the selected cases for a month
// are written into a copy of that template — one workbook per consultant, keeping its styles, its table, its formulas
// and its other sheets. The template is read, not changed.
//
// What is filled (detected by the template's own labels, not by fixed cells):
//  - the table whose columns include the hours (e.g. Día · Fecha · Proyecto · UME · Horas · Actividad · Descripción ·
//    Requerimiento): one row per time entry, the table range adjusted;
//  - the header values next to their labels ("Consultor:", "Mes", "Ejercicio:");
//  - a summary sheet with blocks "Proyecto | Horas" and "Requerimiento | Proyecto | Horas" ending in "Total": rebuilt
//    with the projects and cases of the month, the template's formulas kept per row.
// Formulas are recalculated by Excel when the file is opened.
import JSZip from "jszip";
import { supabase } from "./supabase.js";

const MONTHS_ES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DAYS_ES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
export const monthNameEs = m => MONTHS_ES[m - 1];

/** The .xlsx documents of the projects that look like the customer's hours format (suggested first). */
/** A project document that is the customer's hours-report template (an Excel named / labelled as such): used by
 *  the status reports, never as analysis or spec context. */
export function isHoursTemplateDoc(d) {
  if (!/\.xls[xm]$/i.test(d?.name ?? "")) return false;
  const text = `${d.name} ${d.label ?? ""} ${d.type ?? ""}`;
  return (/(formato|format|plantilla|template)/i.test(text) && /(hora|hour|tiempo|time)/i.test(text))
    || /(reporte de horas|hours report|timesheet|time sheet)/i.test(text);
}

export function findCustomerFormats(projectDocs, projectIds) {
  const out = [];
  for (const pid of projectIds ?? []) {
    for (const d of projectDocs?.[pid] ?? []) {
      if (!/\.xls[xm]$/i.test(d.name ?? "") || !d.url) continue;
      const suggested = isHoursTemplateDoc(d);
      out.push({ ...d, project_id: pid, suggested });
    }
  }
  return out.sort((a, b) => Number(b.suggested) - Number(a.suggested));
}

/** Billable time entries of the cases in a month (all of them when year / month are not given), with what the template needs. */
export async function loadMonthEntries(cases, year, month) {
  const ids = cases.map(c => c.id);
  if (!ids.length) return [];
  let q = supabase.from("time_entries")
    .select("id, date, hours, description, is_billable, activity_id, case_id, consultant_id, consultant:consultant_id(full_name)")
    .in("case_id", ids);
  if (year && month) {
    const from = `${year}-${String(month).padStart(2, "0")}-01`;
    const to = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
    q = q.gte("date", from).lt("date", to);
  }
  const { data: tes, error } = await q.order("date");
  if (error) throw error;
  const rows = (tes ?? []).filter(e => e.is_billable !== false && Number(e.hours) > 0);
  const actIds = [...new Set(rows.map(e => e.activity_id).filter(Boolean))];
  const { data: acts } = actIds.length ? await supabase.from("case_activities").select("id, phase, title").in("id", actIds) : { data: [] };
  const actBy = Object.fromEntries((acts ?? []).map(a => [a.id, a]));
  const caseBy = Object.fromEntries(cases.map(c => [c.id, c]));
  return rows.map(e => {
    const a = actBy[e.activity_id];
    const c = caseBy[e.case_id];
    return { date: e.date, hours: Number(e.hours), consultant: e.consultant?.full_name ?? "", consultant_id: e.consultant_id,
      project: c?.project_name ?? "", requirement: c?.title ?? "", phase: a?.phase ?? null, activityTitle: a?.title ?? "",
      description: (e.description ?? "").trim() || a?.title || "" };
  });
}

/** The template's word for the kind of activity (its list of activities, when the word exists in it). */
export function activityWord(entry) {
  const t = `${entry.activityTitle} ${entry.description}`.toLowerCase();
  if (/an[aá]lisis/.test(t)) return "Análisis";
  if (/documenta/.test(t)) return "Documentación";
  if (/transporte/.test(t)) return "Transporte";
  if (/reuni[oó]n/.test(t)) return "Reunión";
  const p = entry.phase ?? "";
  if (p === "design") return "Diseño";
  if (p === "development") return "Desarrollo";
  if (/_test$/.test(p)) return "Pruebas";
  if (/_adjustment$/.test(p)) return "Corrección";
  return "Gestión";
}

// ── XML helpers (string based, so it runs the same in the browser and in tests) ──
const escX = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colNum = col => col.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = n => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const splitRef = ref => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return { col: m[1], row: Number(m[2]) }; };
const decode = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function sharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join("")));
}
function parseRows(sheetXml) {
  const start = sheetXml.indexOf("<sheetData");
  const open = sheetXml.indexOf(">", start) + 1;
  const end = sheetXml.indexOf("</sheetData>");
  if (start < 0 || end < 0 || sheetXml[open - 2] === "/") return { head: sheetXml, rows: [], tail: "", empty: true };
  const body = sheetXml.slice(open, end);
  const rows = [...body.matchAll(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)].map(m => {
    const xml = m[0];
    const r = Number(/\br="(\d+)"/.exec(xml)[1]);
    const attrs = /^<row\b([^>]*?)\/?>/.exec(xml)[1];
    const cells = [...xml.matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)].map(c => ({ xml: c[0], ref: /\br="([A-Z]+\d+)"/.exec(c[0])[1] }));
    return { r, attrs, cells };
  });
  return { head: sheetXml.slice(0, open), rows, tail: sheetXml.slice(end) };
}
const cellText = (cellXml, sst) => {
  const t = /\bt="(\w+)"/.exec(cellXml)?.[1];
  if (t === "s") return sst[Number(/<v>(\d+)<\/v>/.exec(cellXml)?.[1])] ?? "";
  if (t === "inlineStr") return decode([...cellXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(""));
  return decode(/<v>([\s\S]*?)<\/v>/.exec(cellXml)?.[1] ?? "");
};
const styleOf = cellXml => /\bs="(\d+)"/.exec(cellXml ?? "")?.[1];
const sAttr = s => (s != null ? ` s="${s}"` : "");
const strCell = (ref, s, v) => `<c r="${ref}"${sAttr(s)} t="inlineStr"><is><t xml:space="preserve">${escX(v)}</t></is></c>`;
const numCell = (ref, s, v) => `<c r="${ref}"${sAttr(s)}><v>${Number(v)}</v></c>`;
const fCell = (ref, s, f, str) => `<c r="${ref}"${sAttr(s)}${str ? ' t="str"' : ""}><f>${f}</f></c>`;
const rowXml = (r, attrs, cells) => {
  const a = attrs.replace(/\br="\d+"/, `r="${r}"`).replace(/\sspans="[^"]*"/, "");
  return `<row${a}>${cells.join("")}</row>`;
};
const setCellValue = (row, ref, valueCell) => {
  const i = row.cells.findIndex(c => c.ref === ref);
  if (i >= 0) row.cells[i] = { ref, xml: valueCell };
  else { row.cells.push({ ref, xml: valueCell }); row.cells.sort((a, b) => colNum(splitRef(a.ref).col) - colNum(splitRef(b.ref).col)); }
};
const dropCachedValues = xml => xml.replace(/(<\/f>)<v>[\s\S]*?<\/v>/g, "$1");
const excelSerial = iso => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000; };

const FIELD = [
  ["day", /^(d[ií]a|day)$/i], ["date", /fecha|date/i], ["project", /proyecto|project/i], ["unit", /^(ume|unidad|unit|uom)/i],
  ["hours", /^(horas?|hours?|hrs?)$/i], ["activity", /actividad|activity|tipo/i], ["description", /descripci|description|detalle|detail/i],
  ["requirement", /requerimiento|requirement|caso|case|ticket|req/i], ["consultant", /consultor|consultant|recurso|resource/i],
];

/**
 * Fills a copy of the customer's template with the entries of one consultant in one month.
 * Returns { blob/arrayBuffer (per `as`), filled: number of rows, warnings: [] }.
 */
/** Name of the period of some entries: "Diciembre 2026", "Noviembre – Diciembre 2026", "Noviembre 2026 – Enero 2027". */
export function periodLabelEs(entries) {
  const ds = (entries ?? []).map(e => String(e.date).slice(0, 7)).filter(Boolean).sort();
  if (!ds.length) return "";
  const [y1, m1] = ds[0].split("-").map(Number), [y2, m2] = ds[ds.length - 1].split("-").map(Number);
  if (y1 === y2 && m1 === m2) return `${monthNameEs(m1)} ${y1}`;
  return y1 === y2 ? `${monthNameEs(m1)} – ${monthNameEs(m2)} ${y2}` : `${monthNameEs(m1)} ${y1} – ${monthNameEs(m2)} ${y2}`;
}

// consultant: one name or a list (a report with the hours of every consultant); period: the text for "Mes" and the
// report title when it is not a single month (e.g. the whole project).
export async function fillHoursTemplate(templateBuf, { consultant, entries, month, year, period = null, as = "blob" }) {
  const zip = await JSZip.loadAsync(templateBuf);
  const warnings = [];
  const read = p => zip.file(p)?.async("string");
  const sst = sharedStrings(await read("xl/sharedStrings.xml"));
  const wb = await read("xl/workbook.xml");
  const wbRels = await read("xl/_rels/workbook.xml.rels");
  const relTarget = (rels, id) => new RegExp(`<Relationship[^>]*Id="${id}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
    ?? new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${id}"`).exec(rels)?.[1];
  const sheets = [...wb.matchAll(/<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"[^>]*\/>/g)].map(m => ({ name: decode(m[1]), path: `xl/${relTarget(wbRels, m[2]).replace(/^\/?xl\//, "")}` }));

  // 1 · The table with the hours, and its sheet.
  let target = null;
  for (const sh of sheets) {
    const relsPath = sh.path.replace(/worksheets\//, "worksheets/_rels/") + ".rels";
    const rels = await read(relsPath);
    if (!rels) continue;
    for (const m of rels.matchAll(/<Relationship[^>]*\/>/g)) {
      if (!/\/table"/.test(m[0])) continue;
      const tPath = "xl/" + /Target="([^"]+)"/.exec(m[0])[1].replace(/^\.\.\//, "");
      const tXml = await read(tPath);
      const names = [...tXml.matchAll(/<tableColumn\b[^>]*name="([^"]+)"/g)].map(x => decode(x[1]));
      if (names.some(n => FIELD.find(f => f[0] === "hours")[1].test(n))) { target = { sheet: sh, tPath, tXml, names }; break; }
    }
    if (target) break;
  }
  if (!target) throw new Error("No se encontró en la plantilla una tabla con una columna de horas.");
  const [refA, refB] = /\bref="([A-Z]+\d+):([A-Z]+\d+)"/.exec(target.tXml).slice(1);
  const a = splitRef(refA), b = splitRef(refB);
  const headerRow = a.row;
  const fieldOfCol = {};
  target.names.forEach((n, i) => { const f = FIELD.find(([, re]) => re.test(n.trim())); fieldOfCol[colName(colNum(a.col) + i)] = f?.[0] ?? null; });

  // 2 · Rows of the table: one per entry (styles from the template's first data row).
  let sheetXml = await read(target.sheet.path);
  const parsed = parseRows(sheetXml);
  const first = parsed.rows.find(r => r.r === headerRow + 1);
  const styleByCol = Object.fromEntries((first?.cells ?? []).map(c => [splitRef(c.ref).col, styleOf(c.xml)]));
  const rowAttrs = first?.attrs ?? ` r="${headerRow + 1}"`;
  const sorted = [...entries].sort((x, y) => String(x.date).localeCompare(String(y.date)));
  const n = Math.max(sorted.length, 1);
  const lastRow = headerRow + n;
  const keep = parsed.rows.filter(r => r.r <= headerRow || (r.r > b.row && r.r > lastRow));
  if (parsed.rows.some(r => r.r > b.row && r.r <= lastRow)) warnings.push("La tabla creció sobre filas que tenía debajo; se reemplazaron.");
  const newRows = sorted.map((e, i) => {
    const r = headerRow + 1 + i;
    const cells = [];
    for (let ci = colNum(a.col); ci <= colNum(b.col); ci++) {
      const col = colName(ci); const ref = `${col}${r}`; const s = styleByCol[col];
      const f = fieldOfCol[col];
      const date = new Date(`${String(e.date).slice(0, 10)}T12:00:00Z`);
      if (f === "day") cells.push(strCell(ref, s, DAYS_ES[date.getUTCDay()]));
      else if (f === "date") cells.push(numCell(ref, s, excelSerial(e.date)));
      else if (f === "project") cells.push(strCell(ref, s, e.project));
      else if (f === "unit") cells.push(strCell(ref, s, "Hora"));
      else if (f === "hours") cells.push(numCell(ref, s, Math.round(e.hours * 100) / 100));
      else if (f === "activity") cells.push(strCell(ref, s, activityWord(e)));
      else if (f === "description") cells.push(strCell(ref, s, e.description));
      else if (f === "requirement") cells.push(strCell(ref, s, e.requirement));
      else if (f === "consultant") cells.push(strCell(ref, s, e.consultant));
      else if (s != null) cells.push(`<c r="${ref}"${sAttr(s)}/>`);
    }
    return { r, xml: rowXml(r, rowAttrs, cells) };
  });

  // 3 · Header values next to their labels (above the table).
  const consultantLine = (await Promise.all((Array.isArray(consultant) ? consultant : [consultant]).map(c => consultantLabel(zip, sheets, sst, c)))).join(", ");
  for (const row of keep.filter(r => r.r < headerRow)) {
    for (let i = 0; i < row.cells.length; i++) {
      const text = cellText(row.cells[i].xml, sst).trim();
      const next = row.cells[i + 1];
      if (!next || !text) continue;
      const nextRef = next.ref, s = styleOf(next.xml);
      if (/^(consultor|consultant|recurso)\s*:?$/i.test(text)) setCellValue(row, nextRef, strCell(nextRef, s, consultantLine));
      else if (/^(mes|month)\s*:?$/i.test(text)) setCellValue(row, nextRef, strCell(nextRef, s, period || monthNameEs(month)));
      else if (/^(ejercicio|a[ñn]o|year)\s*:?$/i.test(text)) setCellValue(row, nextRef, numCell(nextRef, s, year));
    }
  }
  const rebuilt = [...keep.filter(r => r.r <= headerRow).map(r => ({ r: r.r, xml: rowXml(r.r, r.attrs, r.cells.map(c => c.xml)) })),
    ...(newRows.length ? newRows : [{ r: headerRow + 1, xml: rowXml(headerRow + 1, rowAttrs, []) }]),
    ...keep.filter(r => r.r > headerRow).map(r => ({ r: r.r, xml: rowXml(r.r, r.attrs, r.cells.map(c => c.xml)) }))].sort((x, y) => x.r - y.r);
  sheetXml = parsed.head + rebuilt.map(r => r.xml).join("") + parsed.tail;
  sheetXml = sheetXml.replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)(\d+)"\/>/, (m0, s0, c1, r1) => `<dimension ref="${s0}:${c1}${Math.max(Number(r1), lastRow)}"/>`);
  zip.file(target.sheet.path, dropCachedValues(sheetXml));
  zip.file(target.tPath, target.tXml.replace(/\bref="([A-Z]+\d+):([A-Z]+)\d+"/g, (m0, s0, c1) => `ref="${s0}:${c1}${lastRow}"`));

  // 4 · Summary sheet: "Proyecto | Horas" and "Requerimiento | … | Horas" blocks ending in "Total".
  for (const sh of sheets) {
    if (sh.path === target.sheet.path) continue;
    const xml = await read(sh.path);
    if (!xml || !/Tabla|\[/.test(xml) || !/<f>/.test(xml)) continue;
    const out = rebuildSummary(xml, sst, sorted, month, year, period);
    if (out) zip.file(sh.path, dropCachedValues(out));
  }

  // 5 · Excel recalculates on open; the old calculation chain is dropped (it lists cells that changed).
  if (zip.file("xl/calcChain.xml")) {
    zip.remove("xl/calcChain.xml");
    zip.file("xl/_rels/workbook.xml.rels", wbRels.replace(/<Relationship[^>]*calcChain[^>]*\/>/, ""));
    const ct = await read("[Content_Types].xml");
    zip.file("[Content_Types].xml", ct.replace(/<Override[^>]*calcChain[^>]*\/>/, ""));
  }
  zip.file("xl/workbook.xml", /<calcPr\b/.test(wb) ? wb.replace(/<calcPr\b([^>]*?)\/>/, (m0, at) => `<calcPr${at.replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"/>`) : wb);

  const content = await zip.generateAsync({ type: as, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  return { content, filled: sorted.length, warnings };
}

// "Name / Role Area" as in the template's own list of people (when the consultant is there), else "Name / Consultor".
async function consultantLabel(zip, sheets, sst, name) {
  const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  for (const sh of sheets) {
    const xml = await zip.file(sh.path)?.async("string");
    if (!xml) continue;
    for (const row of parseRows(xml).rows) {
      const i = row.cells.findIndex(c => norm(cellText(c.xml, sst)) === norm(name));
      if (i < 0) continue;
      const role = cellText(row.cells[i + 1]?.xml ?? "", sst).trim();
      const area = cellText(row.cells[i + 2]?.xml ?? "", sst).trim();
      if (role) return `${name} / ${role}${area ? ` ${area}` : ""}`;
    }
  }
  return `${name} / Consultor`;
}

function rebuildSummary(xml, sst, entries, month, year, period = null) {
  const parsed = parseRows(xml);
  if (parsed.empty || !parsed.rows.length) return null;
  const txt = c => cellText(c.xml, sst).trim();
  const rows = parsed.rows;
  // Blocks: a header row whose first cell is Proyecto / Requerimiento, items, then a row starting with "Total".
  const blocks = [];
  for (let i = 0; i < rows.length; i++) {
    const h = rows[i]; const first = h.cells[0] ? txt(h.cells[0]) : "";
    const kind = /^(proyecto|project)$/i.test(first) ? "project" : /^(requerimiento|requirement|caso|case)$/i.test(first) ? "requirement" : null;
    if (!kind) continue;
    const ti = rows.findIndex((r, j) => j > i && r.cells[0] && /^total$/i.test(txt(r.cells[0])));
    if (ti < 0 || ti === i + 1) continue;
    blocks.push({ kind, header: i, item: i + 1, total: ti });
    i = ti;
  }
  if (!blocks.length) return null;
  const values = { project: [...new Set(entries.map(e => e.project).filter(Boolean))], requirement: [...new Set(entries.map(e => e.requirement).filter(Boolean))] };
  const shiftRefs = (f, from, to) => f.replace(new RegExp(`(\\$?[A-Z]{1,3}\\$?)${from}(?!\\d)`, "g"), `$1${to}`);
  const out = [];
  let cursor = 0, delta = 0;
  const pushRow = (row, newR, mapCell) => out.push(`<row${row.attrs.replace(/\br="\d+"/, `r="${newR}"`).replace(/\sspans="[^"]*"/, "")}>${row.cells.map(c => mapCell ? mapCell(c, newR) : c.xml.replace(/\br="([A-Z]+)\d+"/, `r="$1${newR}"`)).join("")}</row>`);
  for (const bl of blocks) {
    for (; cursor <= bl.header; cursor++) {
      const row = rows[cursor];
      pushRow(row, row.r + delta, (c, nr) => {
        const t = txt(c);
        const col = splitRef(c.ref).col;
        if (/reporte de horas|hours report/i.test(t)) return strCell(`${col}${nr}`, styleOf(c.xml), `Reporte de horas ${period || `${monthNameEs(month)} ${year}`}`);
        return c.xml.replace(/\br="([A-Z]+)\d+"/, `r="$1${nr}"`).replace(/<f>([\s\S]*?)<\/f>/, (m0, f) => `<f>${f}</f>`);
      });
    }
    const itemRow = rows[bl.item];
    const firstNew = itemRow.r + delta;
    const list = values[bl.kind].length ? values[bl.kind] : [""];
    list.forEach((v, k) => {
      const nr = firstNew + k;
      pushRow(itemRow, nr, c => {
        const col = splitRef(c.ref).col;
        if (c === itemRow.cells[0]) return strCell(`${col}${nr}`, styleOf(c.xml), v);
        const f = /<f>([\s\S]*?)<\/f>/.exec(c.xml)?.[1];
        if (f) return fCell(`${col}${nr}`, styleOf(c.xml), shiftRefs(f, itemRow.r, nr), /\bt="str"/.test(c.xml));
        return `<c r="${col}${nr}"${sAttr(styleOf(c.xml))}/>`;
      });
    });
    const lastItem = firstNew + list.length - 1;
    const totalRow = rows[bl.total];
    const oldFirst = itemRow.r, oldLast = rows[bl.total - 1].r;
    const newTotalR = lastItem + 1 + (totalRow.r - oldLast - 1);
    pushRow(totalRow, newTotalR, c => {
      const col = splitRef(c.ref).col;
      const f = /<f>([\s\S]*?)<\/f>/.exec(c.xml)?.[1];
      if (f) return fCell(`${col}${newTotalR}`, styleOf(c.xml), f.replace(new RegExp(`([A-Z]{1,3})${oldFirst}:([A-Z]{1,3})${oldLast}(?!\\d)`, "g"), `$1${firstNew}:$2${lastItem}`));
      return c.xml.replace(/\br="([A-Z]+)\d+"/, `r="$1${newTotalR}"`);
    });
    delta = newTotalR - totalRow.r;
    cursor = bl.total + 1;
  }
  for (; cursor < rows.length; cursor++) { const row = rows[cursor]; pushRow(row, row.r + delta); }
  let res = parsed.head + out.join("") + parsed.tail;
  const maxR = Math.max(...out.map(x => Number(/\br="(\d+)"/.exec(x)[1])));
  res = res.replace(/<dimension ref="([A-Z]+\d+):([A-Z]+)\d+"\/>/, (m0, s0, c1) => `<dimension ref="${s0}:${c1}${maxR}"/>`);
  return res;
}
