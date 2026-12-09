// Project status for the customer (Project → Status tab, /project-status/:token): totals per lifecycle stage of the
// selected cases, their detail, and what the team waits for from the customer (questions to answer, Clean Core
// results to accept, technical test reports to decide, specs to review, proposals to decide). Also the formal
// document, the presentation with charts and the e-mail. Numbers always come from the platform, never from the AI.
import { supabase } from "./supabase.js";
import { buildEmailHtml } from "./utils.js";
import { buildProposalHtml, caseAnnexInfo, preliminaryInfo, cleanCoreAnnexMarkdown, assumptionsAnnexMarkdown } from "./proposals.js";
import { novaMarkSvg } from "./proposalDeck.js";

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const PRE_APPROVAL = ["open", "new", "returned", "estimated", "proposal_pending"];
export const TERMINAL_STATUSES = ["completed", "cancelled", "terminated", "closed"];

// What the customer is asked to do, and the page that does it.
export const WAITING_KINDS = {
  questions:   { path: "questions",   en: n => `Answer ${n} question${n === 1 ? "" : "s"}`, es: n => `Responder ${n} pregunta${n === 1 ? "" : "s"}`, short: ["Questions", "Preguntas"] },
  clean_core:  { path: "clean-core",  en: l => `Accept the Clean Core result${l ? ` (level ${l})` : ""}`, es: l => `Aceptar el resultado Clean Core${l ? ` (nivel ${l})` : ""}`, short: ["Clean Core", "Clean Core"] },
  tech_report: { path: "tech-report", en: () => "Review the technical tests report and decide", es: () => "Revisar el informe de pruebas técnicas y decidir", short: ["Tests report", "Informe de pruebas"] },
  spec_review: { path: "review",      en: () => "Review and approve the specification", es: () => "Revisar y aprobar la especificación", short: ["Spec review", "Revisión de spec"] },
  proposal:    { path: "proposal",    en: t => `Decide on the proposal${t ? ` "${t}"` : ""}`, es: t => `Decidir sobre la propuesta${t ? ` «${t}»` : ""}`, short: ["Proposal", "Propuesta"] },
};
export function waitingText(w, es) {
  const k = WAITING_KINDS[w.kind];
  if (!k) return w.kind;
  const arg = w.kind === "questions" ? (w.count ?? 0) : w.kind === "clean_core" ? w.level : w.kind === "proposal" ? w.title : null;
  return (es ? k.es : k.en)(arg);
}
export const waitingUrl = (w, origin = typeof window !== "undefined" ? window.location.origin : "") =>
  `${origin}/${WAITING_KINDS[w.kind]?.path ?? ""}/${w.token}`;

/** The open links that wait for the customer, per case: { [caseId]: [{ kind, token, since, ... }] } (same rules as project_status_by_token). */
export async function loadWaiting(projectId, cases) {
  const ids = (cases ?? []).map(c => c.id);
  const out = Object.fromEntries(ids.map(id => [id, []]));
  if (!ids.length) return out;
  const now = new Date().toISOString();
  const statusOf = Object.fromEntries((cases ?? []).map(c => [c.id, c.status]));
  const safe = p => p.then(r => r.data ?? []).catch(() => []);
  const [qs, cc, tr, sr, specs, pp] = await Promise.all([
    safe(supabase.from("spec_question_links").select("case_id, token, questions, sent_at, created_at, expires_at").in("case_id", ids).eq("status", "pending").not("sent_at", "is", null).gt("expires_at", now)),
    safe(supabase.from("clean_core_links").select("case_id, token, report, sent_at, expires_at").in("case_id", ids).eq("status", "pending").not("sent_at", "is", null).gt("expires_at", now)),
    safe(supabase.from("tech_test_reports").select("case_id, token, sent_at, expires_at").in("case_id", ids).eq("status", "sent")),
    safe(supabase.from("spec_review_tokens").select("case_id, token, created_at, expires_at").in("case_id", ids).eq("status", "pending").order("created_at", { ascending: false })),
    safe(supabase.from("case_specifications").select("case_id, status, created_at").in("case_id", ids).order("created_at", { ascending: false })),
    safe(supabase.from("project_proposals").select("token, title, sent_at, valid_until, case_ids, status").eq("project_id", projectId).in("status", ["sent", "viewed"])),
  ]);
  const specStatus = {};
  for (const s of specs) if (!(s.case_id in specStatus)) specStatus[s.case_id] = s.status;
  const add = (id, w) => { if (out[id]) out[id].push(w); };
  for (const q of qs) add(q.case_id, { kind: "questions", token: q.token, since: q.sent_at ?? q.created_at, count: (q.questions ?? []).length, expires_at: q.expires_at });
  for (const k of cc) add(k.case_id, { kind: "clean_core", token: k.token, since: k.sent_at, level: k.report?.level ?? null, expires_at: k.expires_at });
  for (const t of tr) if (!t.expires_at || t.expires_at > now) add(t.case_id, { kind: "tech_report", token: t.token, since: t.sent_at, expires_at: t.expires_at });
  const reviewed = new Set();
  for (const r of sr) {
    if (reviewed.has(r.case_id) || specStatus[r.case_id] === "approved" || (r.expires_at && r.expires_at <= now)) continue;
    reviewed.add(r.case_id);
    add(r.case_id, { kind: "spec_review", token: r.token, since: r.created_at, expires_at: r.expires_at });
  }
  for (const p of pp) {
    if (!p.token) continue;
    for (const id of p.case_ids ?? []) if (PRE_APPROVAL.includes(statusOf[id])) add(id, { kind: "proposal", token: p.token, since: p.sent_at, title: p.title, expires_at: p.valid_until });
  }
  for (const id of ids) out[id].sort((a, b) => String(a.since ?? "").localeCompare(String(b.since ?? "")));
  return out;
}

/** Label, color and order of each status, from the project's lifecycle stages (key, label, color). */
export function stageMap(stages, labelOf) {
  const m = {};
  (stages ?? []).forEach((s, i) => { m[s.key] = { label: labelOf?.(s.key) || s.label || s.key, color: s.color || "#6B7280", order: i, terminal: !!s.is_terminal }; });
  // "Proposal pending" is a system stage (not in the templates): right after the estimate.
  if (!m.proposal_pending) {
    const est = m.estimated?.order ?? m.open?.order ?? 0;
    m.proposal_pending = { label: labelOf?.("proposal_pending") || "Proposal pending", color: "#C9922A", order: est + 0.5, terminal: false };
  }
  return m;
}
export const stageOf = (map, key) => map?.[key] ?? { label: String(key ?? "").replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase()), color: "#6B7280", order: 999, terminal: TERMINAL_STATUSES.includes(key) };

/** Totals: by status (in lifecycle order), done / active, cases waiting for the customer and their items. */
export function summarize(cases, map, waiting = {}) {
  const by = {};
  for (const c of cases) by[c.status] = (by[c.status] ?? 0) + 1;
  const byStatus = Object.entries(by).map(([key, count]) => ({ key, count, ...stageOf(map, key) })).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  const items = cases.flatMap(c => (waiting[c.id] ?? c.waiting ?? []).map(w => ({ ...w, case: c })));
  const done = cases.filter(c => TERMINAL_STATUSES.includes(c.status) || stageOf(map, c.status).terminal).length;
  // Not committed yet: new, estimated or waiting for the decision on a proposal.
  const toApprove = cases.filter(c => PRE_APPROVAL.includes(c.status)).length;
  return { total: cases.length, byStatus, done, toApprove, active: cases.length - done - toApprove, waitingCases: new Set(items.map(i => i.case.id)).size, waitingItems: items };
}

const fmtDate = (d, es) => { if (!d) return "—"; try { return new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(es ? "es-MX" : "en-US", { year: "numeric", month: "short", day: "numeric" }); } catch { return String(d); } };
const PRIO = { low: ["Low", "Baja"], medium: ["Medium", "Media"], high: ["High", "Alta"], critical: ["Critical", "Crítica"], urgent: ["Urgent", "Urgente"] };
export const priorityLabel = (p, es) => PRIO[p]?.[es ? 1 : 0] ?? (p ?? "—");

/** Markdown of the formal status document (numbers from the platform). */
export function statusMarkdown({ project, cases, map, waiting, lang = "es", note = "", annexMd = "" }) {
  const es = lang === "es";
  const s = summarize(cases, map, waiting);
  const pct = n => (s.total ? Math.round((n / s.total) * 100) : 0);
  const lines = [];
  lines.push(`## ${es ? "Resumen" : "Summary"}`);
  if (note?.trim()) lines.push(note.trim(), "");
  lines.push(es
    ? `Este informe presenta el estado de **${s.total}** caso${s.total === 1 ? "" : "s"} del proyecto **${project?.name ?? ""}** al ${fmtDate(new Date().toISOString(), true)}: **${s.done}** terminado${s.done === 1 ? "" : "s"} (${pct(s.done)} %), **${s.active}** en curso y **${s.toApprove}** por aprobar${s.waitingCases ? `; **${s.waitingCases}** tienen acciones pendientes de su parte` : ""}.`
    : `This report shows the status of **${s.total}** case${s.total === 1 ? "" : "s"} of the project **${project?.name ?? ""}** as of ${fmtDate(new Date().toISOString(), false)}: **${s.done}** finished (${pct(s.done)}%), **${s.active}** in progress and **${s.toApprove}** to approve${s.waitingCases ? `; **${s.waitingCases}** have actions pending on your side` : ""}.`, "");
  lines.push(`## ${es ? "Casos por estatus" : "Cases by status"}`, `| ${es ? "Estatus" : "Status"} | ${es ? "Casos" : "Cases"} | % |`, "|---|---|---|");
  for (const b of s.byStatus) lines.push(`| ${b.label} | ${b.count} | ${pct(b.count)} % |`);
  lines.push(`| **Total** | **${s.total}** | 100 % |`, "");
  if (s.waitingItems.length) {
    lines.push(`## ${es ? "Pendientes de su parte" : "Pending on your side"}`,
      es ? "Para avanzar, el equipo espera lo siguiente. Cada punto tiene su enlace en la página de estatus." : "To move forward the team is waiting for the following. Each item has its link in the status page.", "",
      `| ${es ? "Caso" : "Case"} | ${es ? "Acción" : "Action"} | ${es ? "Desde" : "Since"} |`, "|---|---|---|");
    for (const w of s.waitingItems) lines.push(`| ${w.case.title} | ${waitingText(w, es)} | ${fmtDate(w.since, es)} |`);
    lines.push("");
  }
  lines.push(`## ${es ? "Detalle de los casos" : "Case detail"}`,
    `| ${es ? "Caso" : "Case"} | ${es ? "Estatus" : "Status"} | ${es ? "Prioridad" : "Priority"} | ${es ? "Consultor(es)" : "Consultant(s)"} | ${es ? "Fecha compromiso" : "Due date"} | ${es ? "Pendiente del cliente" : "Pending on customer"} |`,
    "|---|---|---|---|---|---|");
  for (const c of cases) {
    const ws = waiting[c.id] ?? c.waiting ?? [];
    lines.push(`| ${c.title} | ${stageOf(map, c.status).label} | ${priorityLabel(c.priority, es)} | ${(c.consultants ?? []).join(", ") || "—"} | ${c.due_date ? fmtDate(c.due_date, es) : "—"} | ${ws.length ? ws.map(w => waitingText(w, es)).join("; ") : "—"} |`);
  }
  if (annexMd?.trim()) lines.push("", annexMd.trim());
  return lines.join("\n");
}

/** Loads, for the cases given, the spec notes (Clean Core result and customer questions) and the latest open link
 *  to answer the questions online. Returns { specs: {caseId: notes}, qLinks: {caseId: token} }. */
export async function loadAnnexData(caseIds) {
  if (!caseIds?.length) return { specs: {}, qLinks: {} };
  const [{ data: sp }, { data: ql }] = await Promise.all([
    supabase.from("case_specifications").select("case_id, notes, updated_at").in("case_id", caseIds).order("updated_at", { ascending: false }),
    supabase.from("spec_question_links").select("case_id, token, status, expires_at, created_at").in("case_id", caseIds).order("created_at", { ascending: false }),
  ]);
  const specs = {}, qLinks = {};
  for (const r of sp ?? []) if (!(r.case_id in specs)) specs[r.case_id] = r.notes;
  for (const l of ql ?? []) if (!qLinks[l.case_id] && l.status !== "answered" && (!l.expires_at || new Date(l.expires_at) > new Date())) qLinks[l.case_id] = l.token;
  return { specs, qLinks };
}

/** The proposal's annexes, for the status report: Clean Core result by case and the open questions with their
 *  assumptions and the link to answer them online. No hours, rates or amounts. */
export function statusAnnexMarkdown({ cases, specs, qLinks, origin, lang = "es" }) {
  const es = lang === "es";
  const cc = cleanCoreAnnexMarkdown(cases.map(c => ({ title: c.title, info: caseAnnexInfo(specs?.[c.id]) })), lang);
  const a = assumptionsAnnexMarkdown(cases.map(c => ({ title: c.title, prelim: preliminaryInfo(specs?.[c.id]),
    link: qLinks?.[c.id] ? `${origin}/questions/${qLinks[c.id]}` : null })), lang,
    es ? "Para avanzar con estos casos necesitamos sus respuestas a las preguntas siguientes. Mientras tanto, el análisis trabaja con el supuesto indicado en cada una; sus respuestas lo confirman o lo ajustan."
       : "To move forward with these cases we need your answers to the questions below. Meanwhile the analysis works on the assumption shown for each one; your answers confirm or adjust it.");
  return [cc, a].filter(Boolean).join("\n\n");
}

export function statusDocumentHtml({ project, customer, cases, map, waiting, lang = "es", note = "", preparedBy, partnerName, annexMd = "", attachments = [] }) {
  const es = lang === "es";
  const s = summarize(cases, map, waiting);
  return buildProposalHtml({
    lang, title: es ? "Informe de estatus del proyecto" : "Project status report", subtitle: project?.name ?? "",
    eyebrow: `${partnerName || "Arena"} · ${es ? "Estatus" : "Status"}`,
    meta: [
      { label: es ? "Cliente" : "Customer", value: customer || "—" },
      { label: es ? "Casos" : "Cases", value: String(s.total) },
      { label: es ? "Terminados" : "Finished", value: String(s.done) },
      { label: es ? "En curso" : "In progress", value: String(s.active) },
      { label: es ? "Por aprobar" : "To approve", value: String(s.toApprove) },
      { label: es ? "Pendientes del cliente" : "Pending on customer", value: String(s.waitingItems.length) },
      { label: es ? "Fecha" : "Date", value: fmtDate(new Date().toISOString(), es) },
    ],
    markdown: statusMarkdown({ project, cases, map, waiting, lang, note, annexMd }), attachments,
    preparedBy: preparedBy ?? "", customerName: customer ?? "",
    kindLabel: es ? "Informe de estatus" : "Status report", acceptLabel: es ? "Recibido por" : "Received by",
  });
}

// ── Presentation with charts (self-contained HTML, 16:9 slides, arrows to move, P to print) ──
export function statusDeckHtml({ project, customer, cases, map, waiting, lang = "es", note = "", preparedBy, partnerName }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const s = summarize(cases, map, waiting);
  const pct = n => (s.total ? Math.round((n / s.total) * 100) : 0);
  const date = fmtDate(new Date().toISOString(), es);
  const slides = [];
  slides.push(`<section class="slide cover"><div class="inner"><div class="mark">${novaMarkSvg(64, "c")}</div>
    <div class="kicker">${esc(L("Project status", "Estatus del proyecto"))}</div><h1>${esc(project?.name ?? "")}</h1>
    <p class="lead">${esc(customer || "")}${customer ? " · " : ""}${esc(date)}</p>
    <p class="by">${esc(L("Prepared by", "Preparado por"))} ${esc(preparedBy || partnerName || "")}</p></div></section>`);
  const tiles = [[L("Cases", "Casos"), s.total, "#4F6EF7"], [L("Finished", "Terminados"), s.done, "#10b981"], [L("In progress", "En curso"), s.active, "#60a5fa"], [L("To approve", "Por aprobar"), s.toApprove, "#C9922A"], [L("Pending on your side", "Pendientes de su parte"), s.waitingItems.length, "#f59e0b"]];
  slides.push(`<section class="slide"><div class="inner"><div class="kicker">${esc(L("Summary", "Resumen"))}</div>
    <h2>${esc(es
      ? [s.done ? `${s.done} terminado${s.done === 1 ? "" : "s"}` : null, `${s.active} en curso`, s.toApprove ? `${s.toApprove} por aprobar` : null].filter(Boolean).join(" · ")
      : [s.done ? `${s.done} finished` : null, `${s.active} in progress`, s.toApprove ? `${s.toApprove} to approve` : null].filter(Boolean).join(" · "))}</h2>
    ${note?.trim() ? `<p class="lead">${esc(note.trim())}</p>` : ""}
    <div class="kpis">${tiles.map(([l, v, c]) => `<div class="kpi" style="border-top-color:${c}"><div class="kv">${v}</div><div class="kl">${esc(l)}</div></div>`).join("")}</div>
    ${donut(s, L)}</div></section>`);
  const max = Math.max(1, ...s.byStatus.map(b => b.count));
  slides.push(`<section class="slide"><div class="inner"><div class="kicker">${esc(L("Cases by status", "Casos por estatus"))}</div>
    <h2>${esc(L("Where each case is", "Dónde está cada caso"))}</h2>
    <div class="bars">${s.byStatus.map(b => `<div class="bar-row"><div class="bl">${esc(b.label)}</div><div class="bt"><div class="bf" style="width:${(b.count / max) * 100}%;background:${esc(b.color)}"></div></div><div class="bv">${b.count}<span> · ${pct(b.count)}%</span></div></div>`).join("")}</div></div></section>`);
  if (s.waitingItems.length) {
    const per = 7;
    for (let i = 0; i < s.waitingItems.length; i += per) {
      const chunk = s.waitingItems.slice(i, i + per);
      slides.push(`<section class="slide"><div class="inner"><div class="kicker">${esc(L("Pending on your side", "Pendientes de su parte"))}</div>
        <h2>${esc(L("What we need from you to move forward", "Lo que necesitamos de ustedes para avanzar"))}</h2>
        <div class="wl">${chunk.map(w => `<div class="wi"><div class="wk">${esc(WAITING_KINDS[w.kind]?.short?.[es ? 1 : 0] ?? w.kind)}</div><div class="wt"><b>${esc(w.case.title)}</b><span>${esc(waitingText(w, es))}</span></div><div class="ws">${esc(L("since", "desde"))} ${esc(fmtDate(w.since, es))}</div></div>`).join("")}</div></div></section>`);
    }
  }
  const per = 8;
  for (let i = 0; i < cases.length; i += per) {
    const chunk = cases.slice(i, i + per);
    slides.push(`<section class="slide"><div class="inner"><div class="kicker">${esc(L("Case detail", "Detalle de los casos"))}${cases.length > per ? ` · ${Math.floor(i / per) + 1}/${Math.ceil(cases.length / per)}` : ""}</div>
      <table><thead><tr><th>${esc(L("Case", "Caso"))}</th><th>${esc(L("Status", "Estatus"))}</th><th>${esc(L("Consultant(s)", "Consultor(es)"))}</th><th>${esc(L("Pending on you", "Pendiente de ustedes"))}</th></tr></thead>
      <tbody>${chunk.map(c => { const st = stageOf(map, c.status); const ws = waiting[c.id] ?? c.waiting ?? [];
        return `<tr><td>${esc(c.title)}</td><td><span class="pill" style="background:${esc(st.color)}22;color:${esc(st.color)};border-color:${esc(st.color)}55">${esc(st.label)}</span></td><td>${esc((c.consultants ?? []).join(", ") || "—")}</td><td>${ws.length ? ws.map(w => esc(waitingText(w, es))).join("<br>") : "—"}</td></tr>`; }).join("")}</tbody></table></div></section>`);
  }
  slides.push(`<section class="slide cover"><div class="inner"><div class="mark">${novaMarkSvg(56, "e")}</div><h1>${esc(L("Thank you", "Gracias"))}</h1>
    <p class="lead">${esc(L("The status page with the live detail is in the link we sent you.", "La página de estatus con el detalle actualizado está en el enlace que les enviamos."))}</p></div></section>`);
  return deckShell(slides, { title: `${L("Project status", "Estatus del proyecto")} — ${project?.name ?? ""}`, es });
}

function donut(s, L) {
  const parts = [[s.done, "#10b981", L("Finished", "Terminados")], [s.active, "#60a5fa", L("In progress", "En curso")], [s.toApprove, "#C9922A", L("To approve", "Por aprobar")]].filter(p => p[0] > 0);
  const total = parts.reduce((a, p) => a + p[0], 0) || 1;
  let acc = 0;
  const r = 52, C = 2 * Math.PI * r;
  const arcs = parts.map(([v, c]) => { const len = (v / total) * C; const a = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${c}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 70 70)"/>`; acc += len; return a; }).join("");
  return `<div class="donut"><svg viewBox="0 0 140 140" width="170" height="170"><circle r="${r}" cx="70" cy="70" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="22"/>${arcs}<text x="70" y="76" text-anchor="middle" font-size="22" font-weight="700" fill="#fff">${s.total}</text></svg>
    <div class="legend">${parts.map(([v, c, l]) => `<div><i style="background:${c}"></i>${esc(l)} <b>${v}</b></div>`).join("")}</div></div>`;
}

function deckShell(slides, { title, es }) {
  return `<!DOCTYPE html><html lang="${es ? "es" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap">
<style>
*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;background:#05070d;font-family:'IBM Plex Sans',system-ui,sans-serif;color:#e5e7eb}
.deck{height:100%;overflow-y:auto;scroll-snap-type:y mandatory}
.slide{position:relative;width:100%;aspect-ratio:16/9;max-height:100vh;margin:0 auto;scroll-snap-align:start;background:#0B0F1A;background-image:radial-gradient(circle at 85% -10%,rgba(79,110,247,.25),transparent 55%),linear-gradient(rgba(79,110,247,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(79,110,247,.05) 1px,transparent 1px);background-size:100% 100%,48px 48px,48px 48px;overflow:hidden;border-bottom:1px solid #111827}
.inner{position:absolute;inset:6% 7%;display:flex;flex-direction:column;gap:1.2vw}
.kicker{font-size:1vw;letter-spacing:.18em;text-transform:uppercase;color:#7B9BFF;font-weight:600}
h1{font-size:4vw;font-weight:700;line-height:1.1;color:#fff}h2{font-size:2.6vw;font-weight:700;color:#fff;line-height:1.15}
.lead{font-size:1.4vw;color:#cbd5e1;max-width:70%}.by{font-size:1.1vw;color:#94a3b8}
.cover .inner{justify-content:center}.mark{margin-bottom:1vw}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:1.2vw;margin-top:.5vw}
.kpi{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-top:4px solid;border-radius:14px;padding:1.4vw}
.kv{font-size:3.4vw;font-weight:700;color:#fff;line-height:1}.kl{font-size:1.05vw;color:#94a3b8;margin-top:.5vw}
.donut{display:flex;align-items:center;gap:2vw;margin-top:1vw}.donut svg{width:12vw;height:12vw}
.legend{display:flex;flex-direction:column;gap:.6vw;font-size:1.2vw;color:#cbd5e1}.legend i{display:inline-block;width:1vw;height:1vw;border-radius:3px;margin-right:.6vw;vertical-align:middle}.legend b{color:#fff;margin-left:.4vw}
.bars{display:flex;flex-direction:column;gap:1vw;margin-top:1vw}
.bar-row{display:grid;grid-template-columns:22% 1fr 10%;align-items:center;gap:1.2vw;font-size:1.25vw}
.bl{color:#e2e8f0;text-align:right}.bt{height:2.2vw;background:rgba(255,255,255,.06);border-radius:8px;overflow:hidden}.bf{height:100%;border-radius:8px}
.bv{color:#fff;font-weight:700}.bv span{color:#94a3b8;font-weight:400;font-size:.9vw}
.wl{display:flex;flex-direction:column;gap:.8vw}
.wi{display:grid;grid-template-columns:14% 1fr 16%;gap:1vw;align-items:center;background:rgba(245,158,11,.07);border:1px solid rgba(245,158,11,.3);border-radius:12px;padding:.9vw 1.2vw}
.wk{font-size:.95vw;font-weight:700;color:#fbbf24;text-transform:uppercase;letter-spacing:.06em}.wt{display:flex;flex-direction:column;font-size:1.15vw}.wt b{color:#fff}.wt span{color:#cbd5e1}.ws{font-size:1vw;color:#94a3b8;text-align:right}
table{width:100%;border-collapse:collapse;font-size:1.05vw;margin-top:.6vw}th{text-align:left;color:#94a3b8;font-weight:600;text-transform:uppercase;font-size:.85vw;letter-spacing:.08em;padding:.6vw;border-bottom:1px solid rgba(255,255,255,.15)}
td{padding:.65vw .6vw;border-bottom:1px solid rgba(255,255,255,.07);color:#e2e8f0;vertical-align:top}.pill{display:inline-block;border:1px solid;border-radius:999px;padding:.15vw .7vw;font-size:.9vw;font-weight:600;white-space:nowrap}
.help{position:fixed;bottom:12px;right:16px;font-size:12px;color:#64748b}
@media print{@page{size:16in 9in;margin:0}.help{display:none}.deck{overflow:visible;height:auto}.slide{page-break-after:always;max-height:none;border:0}}
</style></head><body><div class="deck" id="deck">${slides.join("\n")}</div>
<div class="help">${es ? "↑ ↓ para avanzar · P imprimir / PDF" : "↑ ↓ to move · P print / PDF"}</div>
<script>{const d=document.getElementById('deck');const s=[...d.querySelectorAll('.slide')];let i=0;const go=k=>{i=Math.max(0,Math.min(s.length-1,k));s[i].scrollIntoView({behavior:'smooth'})};
addEventListener('keydown',e=>{if(['ArrowDown','ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();go(i+1)}else if(['ArrowUp','ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();go(i-1)}else if(e.key==='p'||e.key==='P')print()});
d.addEventListener('scroll',()=>{i=Math.round(d.scrollTop/(s[0]?.offsetHeight||1))})}</script></body></html>`;
}

/** E-mail with the totals already shown and the link to the status page. */
export function statusEmail({ project, cases, map, waiting, lang = "es", note = "", senderName, platformName }) {
  const es = lang === "es";
  const s = summarize(cases, map, waiting);
  const title = es ? `Estatus del proyecto — ${project?.name ?? ""}` : `Project status — ${project?.name ?? ""}`;
  const rows = s.byStatus.map(b => `<tr><td style="padding:4px 10px 4px 0"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${esc(b.color)};margin-right:6px"></span>${esc(b.label)}</td><td style="padding:4px 0;text-align:right;font-weight:700">${b.count}</td></tr>`).join("");
  const html = buildEmailHtml({
    title, preheader: es ? `${s.total} casos · ${s.done} terminados · ${s.waitingItems.length} pendientes de su parte` : `${s.total} cases · ${s.done} finished · ${s.waitingItems.length} pending on your side`,
    bodyHtml: `<p>${es ? "Hola" : "Hello"} {{name}},</p>`
      + `<p>${es ? `Le compartimos el estatus del proyecto <b>${esc(project?.name ?? "")}</b>: ${s.total} caso(s), ${s.done} terminado(s), ${s.active} en curso y ${s.toApprove} por aprobar.` : `Here is the status of the project <b>${esc(project?.name ?? "")}</b>: ${s.total} case(s), ${s.done} finished, ${s.active} in progress and ${s.toApprove} to approve.`}</p>`
      + (note?.trim() ? `<p>${esc(note.trim())}</p>` : "")
      + `<table role="presentation" style="border-collapse:collapse;margin:6px 0 12px;font-size:14px">${rows}</table>`
      + (s.waitingItems.length ? `<p style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:10px 12px;color:#92400e">${es ? `Hay <b>${s.waitingItems.length}</b> acción(es) pendiente(s) de su parte en ${s.waitingCases} caso(s) (preguntas por responder, resultados por aceptar o documentos por revisar). En la página de estatus encontrará el enlace de cada una.` : `There are <b>${s.waitingItems.length}</b> action(s) pending on your side in ${s.waitingCases} case(s) (questions to answer, results to accept or documents to review). The status page has the link to each one.`}</p>` : "")
      + `<p>${es ? "La página muestra el detalle actualizado de cada caso mientras el enlace esté vigente." : "The page shows the up-to-date detail of each case while the link is valid."}</p>`,
    ctaText: es ? "Ver el estatus del proyecto" : "See the project status", ctaUrl: "{{link_url}}",
    platformName: platformName || "Arena Solutions Platform",
    bottomNote: es ? `Enviado por ${senderName || "el equipo del proyecto"} para el proyecto "${project?.name ?? ""}".` : `Sent by ${senderName || "the project team"} for the project "${project?.name ?? ""}".`,
  });
  return { title, html };
}
