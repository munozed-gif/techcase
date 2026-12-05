// Customer-facing copy of a generated spec (Spec C "SpecC_PropuestaCliente" and Spec D "SpecD_EspecCliente").
// The internal spec keeps everything the team needs; what goes to the customer drops:
//  - the generator's own notes before the first heading ("Nota previa: las instrucciones…"),
//  - the Arena hours (columns and the "Hours calculated by the platform… saved" sentence),
//  - the estimate itself while the solution's Clean Core level needs a business approval first (C / D).
// Settings: spec_analysis_policy.customer_export { hide_arena, strip_preamble, gate_estimate_on_clean_core }.

const HEADING = /^#{1,6}\s/;
const ESTIMATE_HEADING = /^(#{1,6})\s+(\d+[.)]?\s*)?(estimaci[oó]n( de tiempos| preliminar)?|time estimat|estimate|estimation)/i;

/** Generator notes written before the first heading (an internal remark about the instructions, not content). */
export function stripPreamble(md) {
  const text = String(md ?? '');
  const lines = text.split('\n');
  const first = lines.findIndex(l => HEADING.test(l));
  if (first <= 0) return text;
  const pre = lines.slice(0, first).join('\n').trim();
  if (!pre) return lines.slice(first).join('\n');
  // A real title block (a document title or metadata) is kept; a note about the prompt / template is not.
  const internal = /^(\*\*)?(nota previa|nota|note|aclaraci[oó]n|before|antes de|comentario)\b/i.test(pre)
    || /\b(instrucciones|instructions|plantilla|template|prompt|secciones indicadas|sections requested)\b/i.test(pre);
  return internal ? lines.slice(first).join('\n') : text;
}

// Splits a markdown table row into cells (outer pipes optional).
const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
const isSep = row => /^\s*\|?\s*:?-{2,}/.test(row) && /^[\s|:-]+$/.test(row);

/** Drops the table columns whose header matches re (e.g. "Horas Arena"). */
export function dropColumns(md, re) {
  const lines = String(md ?? '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|/.test(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(l);
      const drop = new Set(head.map((h, j) => (re.test(h) ? j : -1)).filter(j => j >= 0));
      if (!drop.size) { out.push(l); continue; }
      const keep = row => { const c = cells(row); return `|${c.filter((_, j) => !drop.has(j)).join('|')}|`; };
      out.push(keep(l));
      let j = i + 1;
      for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) out.push(isSep(lines[j]) ? `|${cells(lines[j]).filter((_, k) => !drop.has(k)).map(() => '---').join('|')}|` : keep(lines[j]));
      i = j - 1;
      continue;
    }
    out.push(l);
  }
  return out.join('\n');
}

/** The Clean Core level written in the spec ("Clean Core nivel C", "Clean Core level: D"…); null when none. */
export function cleanCoreLevelOf(md) {
  const m = String(md ?? '').match(/clean[\s-]*core[^\n]{0,40}?\b(?:nivel|level)\s*:?\s*\**\s*([A-D])\b/i);
  return m ? m[1].toUpperCase() : null;
}

/** Replaces the body of the estimate section with a note (heading kept). */
function gateEstimate(md, es, level) {
  const lines = String(md ?? '').split('\n');
  const at = lines.findIndex(l => ESTIMATE_HEADING.test(l));
  if (at < 0) return md;
  const depth = lines[at].match(/^(#{1,6})/)[1].length;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i++) { const m = lines[i].match(/^(#{1,6})\s/); if (m && m[1].length <= depth) { end = i; break; } }
  const note = es
    ? `La estimación de tiempos se entregará cuando el negocio apruebe la solución: su nivel Clean Core (${level}) requiere esa aprobación previa.`
    : `The time estimate will be delivered once the business approves the solution: its Clean Core level (${level}) requires that approval first.`;
  return [...lines.slice(0, at + 1), '', note, '', ...lines.slice(end)].join('\n');
}

/**
 * Customer copy of a spec. opts: { lang, cleanCoreLevel, policy: { hide_arena, strip_preamble, gate_estimate_on_clean_core } }.
 * The level comes from the SAP solution review (notes.solutionReview.clean_core.level) or, failing that, from the spec text.
 */
export function customerSafeSpec(md, { lang = 'es', cleanCoreLevel = null, policy = {} } = {}) {
  let out = String(md ?? '');
  if (!out) return out;
  const es = lang === 'es';
  if (policy.strip_preamble !== false) out = stripPreamble(out);
  if (policy.hide_arena !== false) {
    out = dropColumns(out, /arena/i);
    out = out.split('\n').filter(l => !/^\s*(horas calculadas por la plataforma|hours calculated by the platform)/i.test(l)
      && !/^\s*(con arena|with arena)\b/i.test(l)).join('\n');
  }
  const level = cleanCoreLevel || cleanCoreLevelOf(out);
  if (policy.gate_estimate_on_clean_core !== false && (level === 'C' || level === 'D')) {
    out = gateEstimate(out, es, level);
    out = dropColumns(out, /^\s*\**\s*(horas|hours|subtotal|total)\b/i);   // no hours anywhere until the approval
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

/**
 * Customer section "Clean Core result" for Spec D, from the limited version of the Clean Core verification
 * (notes.cleanCoreCheck.public): level against the requested one, summary, components in plain words, conclusion and
 * alternatives. No SAP object names: the case is not approved yet. Inserted before the time estimate (or at the end).
 */
/** The Clean Core check stores "complies" as true/false or as text (yes / no / partial). */
export function compliesFlag(v) {
  if (v === true || v === false) return v;
  const s = String(v ?? '').trim().toLowerCase();
  if (['yes', 'si', 'sí', 'true', 'complies', 'cumple'].includes(s)) return true;
  if (['no', 'false', 'does not comply', 'no cumple'].includes(s)) return false;
  return null;
}

export function cleanCoreCustomerSection(cc, lang = 'es') {
  if (!cc?.level) return '';
  const es = lang === 'es';
  const pub = cc.public ?? {};
  const out = [es ? '## Resultado de la verificación Clean Core' : '## Clean Core verification result', ''];
  const ok = compliesFlag(cc.complies);
  const res = ok === true ? (es ? 'cumple' : 'complies') : ok === false ? (es ? 'no cumple el nivel solicitado' : 'does not meet the requested level') : '';
  out.push(es
    ? `**Nivel verificado:** ${cc.level}${cc.requested_level ? ` · **Nivel solicitado:** ${cc.requested_level}` : ''}${res ? ` · **Resultado:** ${res}` : ''}`
    : `**Verified level:** ${cc.level}${cc.requested_level ? ` · **Requested level:** ${cc.requested_level}` : ''}${res ? ` · **Result:** ${res}` : ''}`);
  if (pub.summary) out.push('', String(pub.summary).trim());
  const comps = (Array.isArray(pub.components) ? pub.components : []).filter(c => c?.label);
  if (comps.length) {
    out.push('', es ? '| Componente de la solución | Nivel | Motivo |' : '| Solution component | Level | Reason |', '|---|---|---|');
    for (const c of comps) out.push(`| ${String(c.label).replace(/\|/g, '/')} | ${c.level ?? '—'} | ${String(c.reason ?? '').replace(/\|/g, '/')} |`);
  }
  const alts = (Array.isArray(pub.alternatives) ? pub.alternatives : []).filter(a => a?.title);
  if (alts.length) {
    out.push('', es ? '**Alternativas:**' : '**Alternatives:**');
    for (const a of alts) out.push(`- ${a.level ? `${es ? 'Nivel' : 'Level'} ${a.level}: ` : ''}**${a.title}**${a.benefit ? ` — ${a.benefit}` : ''}`);
  }
  if (pub.conclusion) out.push('', `*${String(pub.conclusion).trim()}*`);
  out.push('', es ? 'El detalle técnico de la solución se entrega con la aprobación del caso.' : 'The technical detail of the solution is delivered once the case is approved.');
  return out.join('\n');
}

/** Spec D text with the Clean Core section before the time estimate (replaces an earlier copy of the section). */
export function withCleanCoreSection(md, cc, lang = 'es') {
  const sec = cleanCoreCustomerSection(cc, lang);
  let text = String(md ?? '').replace(/\n*#{1,3} (Resultado de la verificación Clean Core|Clean Core verification result)[\s\S]*?(?=\n#{1,3} |$)/, '');
  if (!sec || !text) return text;
  const lines = text.split('\n');
  const at = lines.findIndex(l => ESTIMATE_HEADING.test(l));
  if (at < 0) return `${text.trimEnd()}\n\n${sec}\n`;
  return [...lines.slice(0, at), sec, '', ...lines.slice(at)].join('\n');
}
