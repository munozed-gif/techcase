// Project → Status: totals per lifecycle stage of the project's cases (tiles like the dashboard), the list of the
// cases with a shortcut to each one and what the team waits for from the customer, and, for the cases selected
// (all, or by status), the formal document, the presentation with charts and the link for the customer
// (/project-status/:token), e-mailed to the people chosen — the same send card as the questions and the reports.
import { useEffect, useMemo, useState } from "react";
import { BarChart2, CheckCircle2, ChevronRight, FileSpreadsheet, Timer, Clock, Copy, ExternalLink, FileText, FolderOpen, Hourglass, Link2, Loader2, Mail, Paperclip, Presentation, RefreshCw, ScrollText, ShieldCheck, Sparkles } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { openHtml } from "../lib/openDoc.js";
import { QuestionsSendCard } from "./QuestionsSendCard.jsx";
import { CasePhaseBreakdown, loadCaseActivityRows, progressFromRows } from "./CasePhaseBreakdown.jsx";
import { findCustomerFormats, loadMonthEntries, fillHoursTemplate, monthNameEs, periodLabelEs } from "../lib/customerHoursFormat.js";
import { RecipientsLine } from "./CleanCoreCheckPanel.jsx";
import { loadCustomerDirectory } from "../lib/customerDirectory.js";
import { useSystemSettings } from "../hooks/useSystemSettings.jsx";
import { callClaude, publicAppOrigin } from "../lib/utils.js";
import { buildProposalHtml, caseAnnexInfo, preliminaryInfo, htmlToText, specHoursFromNotes } from "../lib/proposals.js";
import {
  loadWaiting, loadHours, hoursSummary, hoursOfCase, stageMap, stageOf, summarize, waitingText, waitingUrl, WAITING_KINDS, priorityLabel, TERMINAL_STATUSES,
  statusDocumentHtml, statusDeckHtml, statusEmail, loadAnnexData, statusAnnexMarkdown,
} from "../lib/projectStatus.js";

const clip = (s, n = 7000) => { const t = String(s ?? "").trim(); return t.length > n ? t.slice(0, n) + "\n…" : t; };
async function docText(d) {
  try {
    if (/\.html?$/i.test(d.file_name) || (d.file_type ?? "").includes("html")) { const r = await fetch(d.file_url); return htmlToText(await r.text(), 8000); }
    const r = await fetch("/api/extract-text", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: d.file_url, fileName: d.file_name }) });
    const { text } = await r.json(); return clip(text, 8000);
  } catch { return ""; }
}


const fmtD = (d, es) => { if (!d) return "—"; try { return new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(es ? "es" : "en", { day: "numeric", month: "short", year: "numeric" }); } catch { return d; } };

// project.scope === "customer": the status of a customer over all its projects (project = { id: customer id, name:
// customer name, scope: "customer" }, projectIds = its projects, each case carries project_name). Same view, its own
// links (/customer-status/:token).
export function ProjectStatusTab({ project, projectIds = null, auth, cases, stages, labelOf, onOpenCase, lang }) {
  const isCust = project?.scope === "customer";
  const linkCfg = isCust
    ? { table: "customer_status_links", path: "customer-status", rpc: "customer_status_send", key: "customer_id" }
    : { table: "project_status_links", path: "project-status", rpc: "project_status_send", key: "project_id" };
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const ss = useSystemSettings() ?? {};
  const settings = ss.settings ?? {};
  const map = useMemo(() => stageMap(stages, labelOf), [stages, labelOf]);
  const [waiting, setWaiting] = useState({});
  const [hours, setHours] = useState({});
  const [openProj, setOpenProj] = useState({});        // project groups open (one project: open)
  const [openCase, setOpenCase] = useState({});        // cases open (progress per phase)               // { caseId: { est, hours, pct } } — as in each case's Status tab
  const [loadingW, setLoadingW] = useState(true);
  const [selected, setSelected] = useState(() => new Set(cases.filter(c => !TERMINAL_STATUSES.includes(c.status)).map(c => c.id)));
  const [filter, setFilter] = useState(null);           // status shown in the list (null: all)
  const [note, setNote] = useState("");
  const [customer, setCustomer] = useState(null);
  const [partnerName, setPartnerName] = useState(null);
  const [links, setLinks] = useState([]);
  const [send, setSend] = useState(null);               // { link } — send card open
  const [copied, setCopied] = useState(null);
  // Proposal-style annexes (Clean Core by case, open questions with the link to answer them, attached documents and
  // their summary) — for a global report of cases that may already sit in another proposal. No hours or amounts.
  const [withAnnex, setWithAnnex] = useState(false);
  const [annex, setAnnex] = useState({ specs: {}, qLinks: {}, docs: [] });
  const [annexLoading, setAnnexLoading] = useState(false);
  const [attach, setAttach] = useState(() => new Set());
  const [summary, setSummary] = useState(null);           // { md, html }
  const [sumBusy, setSumBusy] = useState(false);
  const [annexErr, setAnnexErr] = useState(null);

  const caseList = useMemo(() => cases.map(c => ({
    ...c, consultants: (c.case_assignments ?? []).map(a => a.users?.full_name).filter(Boolean),
  })).sort((a, b) => stageOf(map, a.status).order - stageOf(map, b.status).order || String(a.title).localeCompare(String(b.title))), [cases, map]);
  const sel = caseList.filter(c => selected.has(c.id));
  const all = summarize(caseList, map, waiting);
  const selSum = summarize(sel, map, waiting);
  const shown = filter ? caseList.filter(c => c.status === filter) : caseList;
  const pname = c => c.project_name || project.name;
  const hAll = hoursSummary(caseList, map, hours, pname);
  const hSel = hoursSummary(sel, map, hours, pname);

  async function loadW() {
    setLoadingW(true);
    const [w, h] = await Promise.all([
      loadWaiting(isCust ? (projectIds ?? []) : project.id, cases).catch(() => ({})),
      loadHours(cases.map(c => c.id)).catch(() => ({})),
    ]);
    setWaiting(w); setHours(h);
    setLoadingW(false);
  }
  const loadLinks = () => supabase.from(linkCfg.table).select("*").eq(linkCfg.key, project.id).order("created_at", { ascending: false }).limit(20)
    .then(({ data }) => setLinks(data ?? []));
  useEffect(() => { loadW(); }, [project.id, cases.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    loadLinks();
    if (isCust) setCustomer(project.name);
    else if (project.customer_id) supabase.from("customers").select("name").eq("id", project.customer_id).maybeSingle().then(({ data }) => setCustomer(data?.name ?? null));
    if (project.partner_id) supabase.from("partners").select("name").eq("id", project.partner_id).maybeSingle().then(({ data }) => setPartnerName(data?.name ?? null));
  }, [project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = id => setSelected(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleStatus = key => setSelected(s => {
    const ids = caseList.filter(c => c.status === key).map(c => c.id);
    const allIn = ids.every(id => s.has(id));
    const n = new Set(s); ids.forEach(id => (allIn ? n.delete(id) : n.add(id))); return n;
  });
  const allSelected = caseList.length > 0 && caseList.every(c => selected.has(c.id));
  const selKey = sel.map(c => c.id).sort().join(",");
  useEffect(() => {
    if (!withAnnex || !sel.length) return;
    let off = false;
    setAnnexLoading(true);
    const ids = sel.map(c => c.id);
    Promise.all([loadAnnexData(ids),
      supabase.from("case_documents").select("id, case_id, file_name, file_url, file_type, created_at").in("case_id", ids).order("created_at", { ascending: false })])
      .then(([a, { data: docs }]) => {
        if (off) return;
        setAnnex({ ...a, docs: docs ?? [] });
        // By default the latest Spec C (customer proposal) and Spec D (functional spec for the customer) of each case.
        setAttach(prev => {
          const n = new Set(prev);
          for (const id of ids) {
            if ((docs ?? []).some(d => d.case_id === id && n.has(d.id))) continue;
            for (const re of [/^SpecC_/i, /^SpecD_/i]) { const d = (docs ?? []).find(x => x.case_id === id && re.test(x.file_name ?? "")); if (d) n.add(d.id); }
          }
          return n;
        });
      })
      .catch(e => { if (!off) setAnnexErr(e.message); })
      .finally(() => { if (!off) setAnnexLoading(false); });
    return () => { off = true; };
  }, [withAnnex, selKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const annexCases = sel.map(c => ({ ...c, info: caseAnnexInfo(annex.specs[c.id]), prelim: preliminaryInfo(annex.specs[c.id]), qLink: annex.qLinks[c.id] ?? null }));
  const attachList = () => annex.docs.filter(d => attach.has(d.id) && selected.has(d.case_id))
    .map(d => ({ ...d, case_title: caseList.find(c => c.id === d.case_id)?.title ?? "" }));
  const annexMd = () => withAnnex ? statusAnnexMarkdown({ cases: sel, specs: annex.specs, qLinks: annex.qLinks, origin: publicAppOrigin(), lang }) : "";
  // What the status link carries (platform.annex / platform.summary_html): per case its Clean Core result, open
  // questions with the link to answer them, its functional spec for the customer (Spec D) and the other attached
  // documents; plus the attachments summary. The status page shows them as cards, like the proposal's.
  const latestDoc = (cid, re) => annex.docs.find(d => d.case_id === cid && re.test(d.file_name ?? ""));
  const annexPayload = () => {
    if (!withAnnex) return {};
    const att = attachList();
    return {
      annex: { cases: annexCases.map(c => {
        const d = latestDoc(c.id, /^SpecD_/i);
        return { id: c.id, title: c.title, info: c.info, open_questions: c.prelim.open.length, q_token: c.qLink ?? null,
          spec_d: d ? { file_name: d.file_name, file_url: d.file_url } : null,
          files: att.filter(a => a.case_id === c.id && a.id !== d?.id).map(a => ({ file_name: a.file_name, file_url: a.file_url })) };
      }) },
      summary_html: summary?.html ?? null,
    };
  };
  const docArgs = () => ({ project, customer, cases: sel, map, waiting, lang, note, preparedBy: auth.profile?.full_name ?? "", partnerName, hours,
    annexMd: annexMd(), attachments: withAnnex ? attachList() : [] });

  // Attachments summary: like the proposal's (one document, per case: objective, scope, what is built…), no hours.
  async function generateSummary() {
    setSumBusy(true); setAnnexErr(null);
    try {
      const atts = attachList();
      if (!atts.length) throw new Error(L("Tick the documents to attach first.", "Marca primero los documentos a anexar."));
      const blocks = [];
      for (const c of sel) {
        const texts = [];
        for (const a of atts.filter(x => x.case_id === c.id)) { const t = await docText(a); if (t) texts.push(`DOCUMENT "${a.file_name}":\n${clip(t)}`); }
        if (texts.length) blocks.push(`### CASE: ${c.title}\n\n${texts.join("\n\n")}`);
      }
      if (!blocks.length) throw new Error(L("Could not read the text of the documents.", "No se pudo leer el texto de los documentos."));
      const H = es ? ["Objetivo", "Alcance", "Qué se construye", "Integraciones", "Supuestos y puntos abiertos"]
                   : ["Objective", "Scope", "What is built", "Integrations", "Assumptions and open points"];
      const system = `You summarize the technical documents attached to a project status report into ONE document for the customer. Write in ${es ? "Spanish" : "English"}, clear and concise.
Output GitHub-flavoured markdown only. Start with "## ${es ? "Introducción" : "Introduction"}" (2-3 sentences: what this document contains). Then one "## " section per case, titled with the case name exactly as given, and inside it these "### " subsections when the material has them: ${H.join(", ")}.
Use bullet points; under "${H[2]}" list the technical objects (programs, classes, tables, Fiori apps, services) with a short purpose each.
Rules: NEVER write prices, rates, amounts or hours. Use only facts from the documents; do not invent. About 150-250 words per case.`;
      const resp = await callClaude({
        system, messages: [{ role: "user", content: `PROJECT: ${project.name}\n\n${blocks.join("\n\n---\n\n")}` }], max_tokens: 8000,
        model: settings?.ai_model ?? "claude-haiku-5-5", feature: "status_summary", projectId: isCust ? undefined : project.id, outputLang: lang,
      });
      const md = (typeof resp === "string" ? resp : (resp?.content ?? []).filter(b => b.type === "text").map(b => b.text).join("\n")).trim()
        .replace(/^```(?:markdown|md)?\s*\n/i, "").replace(/\n```\s*$/, "").trim();
      if (!md) throw new Error(L("The AI returned no text. Try again.", "La IA no devolvió texto. Inténtalo de nuevo."));
      // Both estimates per case, like the proposal's summary (hours only, no rates or amounts): from each case's spec.
      const hrs = v => `${(Number(v) || 0).toLocaleString(es ? "es" : "en-US", { maximumFractionDigits: 1 })} h`;
      const hl = sel.map(c => ({ title: c.title, h: specHoursFromNotes(annex.specs[c.id]) })).filter(x => x.h);
      const hoursTable = hl.length ? [
        `## ${es ? "Horas estimadas por caso" : "Estimated hours per case"}`,
        `| ${es ? "Caso" : "Case"} | ${es ? "Horas estándar" : "Standard hours"} | ${es ? "Horas Arena" : "Arena hours"} |`, "|---|---|---|",
        ...hl.map(x => `| ${x.title} | ${hrs(x.h.standard)} | ${hrs(x.h.arena)} |`),
        `| **Total** | **${hrs(hl.reduce((t, x) => t + (Number(x.h.standard) || 0), 0))}** | **${hrs(hl.reduce((t, x) => t + (Number(x.h.arena) || 0), 0))}** |`,
      ].join("\n") : "";
      const html = buildProposalHtml({
        lang, title: es ? "Resumen técnico de los casos" : "Technical summary of the cases", subtitle: project.name,
        eyebrow: `${partnerName || "Arena"} · ${es ? "Estatus" : "Status"}`,
        meta: [
          { label: es ? "Cliente" : "Customer", value: customer || "—" },
          { label: es ? "Casos" : "Cases", value: String(blocks.length) },
          { label: es ? "Documentos" : "Documents", value: String(atts.length) },
          { label: es ? "Fecha" : "Date", value: fmtD(new Date().toISOString(), es) },
        ],
        markdown: hoursTable ? `${md}\n\n${hoursTable}` : md, attachments: atts, preparedBy: auth.profile?.full_name ?? "", customerName: customer ?? "",
        kindLabel: es ? "Resumen de anexos" : "Attachments summary", acceptLabel: es ? "Recibido por" : "Received by",
      });
      setSummary({ md, html });
      openHtml(html);
    } catch (e) { setAnnexErr(e.message); }
    setSumBusy(false);
  }

  // Document / presentation: per project the cases (name and status) and, per case with a plan, its progress per phase
  // with the activities and hours (read when the document is built).
  const [building, setBuilding] = useState(null);
  async function openWithDetail(kind) {
    setBuilding(kind);
    try {
      const withPlan = sel.filter(c => { const h = hoursOfCase(c, hours); return h && (Number(h.est) > 0 || Number(h.hours) > 0); });
      const detail = {};
      await Promise.all(withPlan.map(async c => { detail[c.id] = progressFromRows(await loadCaseActivityRows(c.id), es); }));
      const args = { ...docArgs(), detail };
      openHtml(kind === "deck" ? statusDeckHtml(args) : statusDocumentHtml(args));
    } catch (e) { alert(e?.message ?? String(e)); }
    setBuilding(null);
  }

  // Hours report in the customer's own format (a template attached to the project's documents), per consultant and month.
  const formatProjectIds = isCust ? (projectIds ?? []) : [project.id];
  const formats = useMemo(() => findCustomerFormats(settings.project_docs ?? {}, formatProjectIds), [settings.project_docs, formatProjectIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [formatUrl, setFormatUrl] = useState(null);
  const chosenFormat = formats.find(f => f.url === formatUrl) ?? formats.find(f => f.suggested) ?? null;
  // "" = every billable hour of the selected cases (the same total as the formal document and the presentation).
  const [month, setMonth] = useState("");
  const [fmtResult, setFmtResult] = useState(null);     // { files: [{ name, hours, rows }] } | { error } | { empty }
  const [askFormat, setAskFormat] = useState(false);    // before sending the link: ask for the customer's format
  async function generateCustomerFormat() {
    if (!chosenFormat) return false;
    setBuilding("format"); setFmtResult(null);
    try {
      const [y, m] = month ? month.split("-").map(Number) : [null, null];
      const entries = await loadMonthEntries(sel, y, m);
      if (!entries.length) { setFmtResult({ empty: true }); setBuilding(null); return false; }
      const res = await fetch(chosenFormat.url);
      if (!res.ok) throw new Error(L("Could not read the customer's template.", "No se pudo leer la plantilla del cliente."));
      const buf = await res.arrayBuffer();
      // One file with every consultant's hours: its total matches the project's registered hours.
      const consultants = [...new Set(entries.map(e => e.consultant || "—"))];
      const period = month ? `${monthNameEs(m)} ${y}` : periodLabelEs(entries);
      const lastYear = Number(String(entries[entries.length - 1].date).slice(0, 4));
      const out = await fillHoursTemplate(buf, { consultant: consultants, entries, month: m ?? 12, year: y ?? lastYear, period: month ? null : period });
      const base = chosenFormat.name.replace(/\.xls[xm]$/i, "");
      const fileName = `${base} - ${period}.xlsx`;
      const url = URL.createObjectURL(out.content);
      const a = document.createElement("a"); a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      // Kept in the private "status-reports" bucket: the e-mail and the status page link to it, and it downloads only
      // while the status link is valid (status-report-file function).
      let stored = null;
      try {
        const key = `${project.id}/${Date.now()}-${fileName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: upErr } = await supabase.storage.from("status-reports").upload(key, out.content, { upsert: false, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
        if (!upErr) stored = `status-reports/${key}`;
      } catch { /* the file was downloaded anyway */ }
      const r1 = n => Math.round(n * 100) / 100;
      const byConsultant = consultants.map(c => { const l = entries.filter(e => (e.consultant || "—") === c); return { consultant: c, rows: l.length, hours: r1(l.reduce((t, e) => t + e.hours, 0)) }; });
      const files = [{ name: fileName, path: stored, consultant: consultants.join(", "), rows: entries.length, hours: r1(entries.reduce((t, e) => t + e.hours, 0)), byConsultant }];
      setFmtResult({ files });
      setBuilding(null);
      return true;
    } catch (e) { setFmtResult({ error: e?.message ?? String(e) }); setBuilding(null); return false; }
  }
  const downloads = () => (fmtResult?.files ?? []).filter(f => f.path).map(f => ({ name: f.name, path: f.path }));
  const openSend = () => setSend({ link: null, key: Date.now() });

  async function createLink() {
    if (!sel.length) throw new Error(L("Select at least one case.", "Seleccione al menos un caso."));
    const stagesSnap = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, { label: v.label, color: v.color, order: v.order, terminal: v.terminal }]));
    const { data, error } = await supabase.from(linkCfg.table).insert({
      [linkCfg.key]: project.id, case_ids: sel.map(c => c.id), title: project.name, note: note.trim() || null,
      platform: { name: settings.platform_name || "Arena Solutions Platform", lang, stages: stagesSnap, partner: partnerName, downloads: downloads(), ...annexPayload() },
    }).select().single();
    if (error) throw error;
    loadLinks();
    return data;
  }
  async function loadPeople() {
    const dir = await loadCustomerDirectory(project.customer_id ?? null).catch(() => ({ people: [] }));
    return {
      customerId: dir.customerId ?? null,
      people: (dir.people ?? []).map(d => ({ key: `d:${d.email}`, name: d.full_name ?? "", email: d.email, role: d.role || "key_user",
        label: L("Customer", "Cliente"), checked: false, dir: d })),
    };
  }
  async function revoke(l) {
    if (!window.confirm(L("Revoke this link? The customer will not be able to open it.", "¿Revocar este enlace? El cliente ya no podrá abrirlo."))) return;
    await supabase.from(linkCfg.table).update({ status: "revoked" }).eq("id", l.id);
    loadLinks();
  }
  const copy = async l => { try { await navigator.clipboard.writeText(`${window.location.origin}/${linkCfg.path}/${l.token}`); } catch { /* shown in the list */ } setCopied(l.id); setTimeout(() => setCopied(null), 2500); };

  const tile = (label, value, color, Icon, onClick, active) => (
    <button type="button" key={label} onClick={onClick} disabled={!onClick}
      className={`text-left rounded-xl p-3 border transition ${active ? "ring-2 ring-offset-1" : ""} ${onClick ? "hover:shadow-sm" : "cursor-default"}`}
      style={{ background: `${color}14`, borderColor: `${color}40`, ...(active ? { "--tw-ring-color": color } : {}) }}>
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: `${color}26`, color }}><Icon size={15} /></span>
        <span className="text-2xl font-bold text-gray-900 dark:text-white">{value}</span>
      </div>
      <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 leading-tight">{label}</p>
    </button>
  );

  return (
    <div className="space-y-4">
      {/* Totals: like the dashboard snapshot (a status tile filters the list) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
        {tile(L("Total cases", "Casos totales"), all.total, "#4F6EF7", FolderOpen, () => setFilter(null), !filter)}
        {tile(L("Finished", "Terminados"), all.done, "#10b981", CheckCircle2)}
        {tile(L("In progress", "En curso"), all.active, "#60a5fa", Clock)}
        {tile(L("To approve", "Por aprobar"), all.toApprove, "#C9922A", Clock)}
        {tile(L("Waiting for the customer", "Esperando al cliente"), loadingW ? "…" : all.waitingCases, "#f59e0b", Hourglass)}
        {all.byStatus.map(b => tile(b.label, b.count, b.color, Clock, () => setFilter(f => (f === b.key ? null : b.key)), filter === b.key))}
        {tile(L("Hours logged", "Horas registradas"), loadingW ? "…" : `${hAll.hours} h`, "#10b981", Timer)}
        {tile(L("Hours estimated", "Horas estimadas"), loadingW ? "…" : `${hAll.est} h`, "#60a5fa", Timer)}
        {tile(L("Progress (hours)", "Avance (horas)"), loadingW ? "…" : `${hAll.pct}%`, "#4F6EF7", BarChart2)}
      </div>

      {/* Cases: select all / by status, shortcut to the case, what the customer has pending */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-gray-100 dark:border-white/10">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200 cursor-pointer">
            <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(caseList.map(c => c.id)))} />
            {L("All", "Todos")}
          </label>
          <span className="text-[11px] text-gray-400">{L("Select by status", "Marcar por estatus")}:</span>
          {all.byStatus.map(b => {
            const ids = caseList.filter(c => c.status === b.key).map(c => c.id);
            const on = ids.every(id => selected.has(id)), some = ids.some(id => selected.has(id));
            return (
              <button key={b.key} type="button" onClick={() => toggleStatus(b.key)}
                className="text-[11px] font-semibold rounded-full px-2 py-0.5 border"
                style={on ? { background: b.color, color: "#fff", borderColor: b.color } : { color: b.color, borderColor: `${b.color}66`, background: some ? `${b.color}14` : "transparent" }}>
                {b.label} · {b.count}
              </button>
            );
          })}
          <span className="ml-auto text-xs text-gray-500">{sel.length} {L("selected", "seleccionados")}</span>
          <button type="button" onClick={loadW} title={L("Refresh", "Actualizar")} className="p-1 text-gray-400 hover:text-gray-600"><RefreshCw size={13} className={loadingW ? "animate-spin" : ""} /></button>
        </div>
        {/* Per project (collapsible): its cases by stage and hours; each case (collapsible): what waits for the
            customer and the progress per phase with the activity detail, as in the case's Status tab. */}
        <div className="divide-y divide-gray-100 dark:divide-white/5">
          {shown.length === 0 && <p className="text-sm text-gray-400 px-3 py-6 text-center">{L("No cases.", "Sin casos.")}</p>}
          {hAll.byProject.map(g => {
            const list = shown.filter(c => (pname(c) || "—") === g.name);
            if (!list.length) return null;
            const pOpen = openProj[g.name] ?? hAll.byProject.length === 1;
            return (
              <div key={g.name}>
                <button type="button" onClick={() => setOpenProj(o => ({ ...o, [g.name]: !pOpen }))}
                  className="w-full grid grid-cols-[minmax(0,1fr)_auto_10rem] items-center gap-3 px-3 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-white/5">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-800 dark:text-white">
                      <ChevronRight size={14} className={`flex-shrink-0 text-gray-400 transition-transform ${pOpen ? "rotate-90" : ""}`} />
                      <span className="truncate">{g.name}</span>
                    </span>
                    <span className="block text-[11px] text-gray-500 ml-5">
                      {g.cases} {L("cases", "casos")} · {g.done} {L("finished", "terminados")} · {g.active} {L("in progress", "en curso")} · {g.toApprove} {L("to approve", "por aprobar")}
                    </span>
                  </span>
                  <span className="text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">{loadingW ? "…" : `${g.hours} / ${g.est} h`}</span>
                  <span className="flex items-center gap-2"><span className="flex-1 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><span className="block h-full bg-blue-500 rounded-full" style={{ width: `${g.pct}%` }} /></span><b className="text-xs w-9 text-right text-gray-700 dark:text-gray-200">{g.pct}%</b></span>
                </button>
                {pOpen && (
                  <div className="pb-1">
                    {list.map(c => {
                      const st = stageOf(map, c.status);
                      const ws = waiting[c.id] ?? [];
                      const cOpen = !!openCase[c.id];
                      return (
                        <div key={c.id} className="pl-7 pr-3">
                          <div className="flex flex-wrap items-center gap-2 py-1.5">
                            <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                            <button type="button" onClick={() => setOpenCase(o => ({ ...o, [c.id]: !cOpen }))} className="p-0.5 text-gray-400 hover:text-gray-600" title={L("Detail", "Detalle")}>
                              <ChevronRight size={14} className={`transition-transform ${cOpen ? "rotate-90" : ""}`} />
                            </button>
                            <button type="button" onClick={() => onOpenCase?.(c)} className="text-sm font-medium text-blue-700 dark:text-blue-300 hover:underline text-left inline-flex items-center gap-1 min-w-0">
                              <span className="truncate">{c.title}</span><ExternalLink size={11} className="opacity-60 flex-shrink-0" />
                            </button>
                            <span className="text-[10px] font-bold rounded-full px-2 py-0.5 border" style={{ color: st.color, borderColor: `${st.color}55`, background: `${st.color}14` }}>{st.label}</span>
                            {ws.length > 0 && <span className="text-[10px] font-semibold rounded-full px-2 py-0.5 bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 inline-flex items-center gap-1"><Hourglass size={10} />{ws.length}</span>}
                          </div>
                          {cOpen && (
                            <div className="ml-12 mb-2 p-3 rounded-lg bg-gray-50 dark:bg-gray-800/60 space-y-2">
                              {ws.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {ws.map((w, i) => (
                                    <a key={i} href={waitingUrl(w)} target="_blank" rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] rounded-lg px-2 py-0.5 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 hover:underline">
                                      <Hourglass size={10} />{waitingText(w, es)} · {L("since", "desde")} {fmtD(w.since, es)}
                                    </a>
                                  ))}
                                </div>
                              )}
                              <CasePhaseBreakdown load={() => loadCaseActivityRows(c.id)} es={es} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {hAll.byProject.length > 1 && (
            <div className="grid grid-cols-[minmax(0,1fr)_auto_10rem] items-center gap-3 px-3 py-2 text-sm font-bold text-gray-800 dark:text-white">
              <span>Total · {all.total} {L("cases", "casos")}</span><span className="text-xs whitespace-nowrap">{hAll.hours} / {hAll.est} h</span><span className="text-xs text-right">{hAll.pct}%</span>
            </div>
          )}
        </div>
      </div>

      {/* For the customer: document, presentation, link by e-mail — of the selected cases */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <BarChart2 size={16} className="text-blue-600" />
          <p className="text-sm font-semibold text-gray-800 dark:text-white">{L("Status for the customer", "Estatus para el cliente")}</p>
          <span className="text-xs text-gray-500">· {selSum.total} {L("cases", "casos")} · {selSum.done} {L("finished", "terminados")} · {hSel.hours} / {hSel.est} h · {selSum.waitingItems.length} {L("pending on the customer", "pendientes del cliente")}</span>
        </div>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)}
          placeholder={L("Message for the customer (optional): shown at the top of the document, the presentation and the page.", "Mensaje para el cliente (opcional): se muestra al inicio del documento, la presentación y la página.")}
          className="w-full rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 p-2 text-sm" />
        <div className="rounded-xl border border-gray-100 dark:border-white/10 p-3 space-y-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-200 cursor-pointer">
            <input type="checkbox" checked={withAnnex} onChange={e => setWithAnnex(e.target.checked)} />
            <ShieldCheck size={13} className="text-emerald-600" />
            {L("Include the proposal annexes (Clean Core by case, open questions with the link to answer them, attached documents)",
               "Incluir los anexos de propuesta (Clean Core por caso, preguntas pendientes con su enlace para responder, documentos anexos)")}
          </label>
          {withAnnex && (annexLoading ? <p className="text-[11px] text-gray-400 flex items-center gap-1"><Loader2 size={11} className="animate-spin" />{L("Reading the cases…", "Leyendo los casos…")}</p> : (
            <div className="space-y-2">
              {annexCases.map(c => {
                const docs = annex.docs.filter(d => d.case_id === c.id);
                const cc = c.info.clean_core;
                return (
                  <div key={c.id} className="text-xs">
                    <p className="font-semibold text-gray-800 dark:text-gray-100">{c.title}
                      <span className="font-normal text-gray-500"> · {cc ? `Clean Core ${cc.level}${cc.complies === true ? ` (${L("complies", "cumple")})` : cc.complies === false ? ` (${L("does not comply", "no cumple")})` : ""}` : L("no Clean Core result", "sin resultado Clean Core")}
                        {` · ${c.prelim.open.length} ${L("open questions", "preguntas abiertas")}`}
                        {c.prelim.open.length ? (c.qLink ? ` · ${L("answer link ready", "enlace para responder listo")}` : ` · ${L("no answer link yet (create it in the case)", "sin enlace para responder (créalo en el caso)")}`) : ""}</span>
                    </p>
                    {docs.length > 0 && (
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5 pl-2">
                        {docs.map(d => (
                          <label key={d.id} className="inline-flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300 cursor-pointer">
                            <input type="checkbox" checked={attach.has(d.id)} onChange={() => setAttach(s => { const n = new Set(s); n.has(d.id) ? n.delete(d.id) : n.add(d.id); return n; })} />
                            <Paperclip size={10} />{d.file_name}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" disabled={sumBusy || !attachList().length} onClick={generateSummary}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">
                  {sumBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}{summary ? L("Regenerate attachments summary", "Regenerar resumen de anexos") : L(`Attachments summary (${attachList().length} files)`, `Resumen de anexos (${attachList().length} archivos)`)}
                </button>
                {summary && <button type="button" onClick={() => openHtml(summary.html)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5">
                  <ScrollText size={13} />{L("Open attachments summary", "Abrir resumen de anexos")}</button>}
              </div>
              {annexErr && <p className="text-[11px] text-red-600">{annexErr}</p>}
              <p className="text-[11px] text-gray-400">{L("The formal document adds the annexes at the end, like a proposal but without investment or acceptance. The link sent to the customer shows them as cards: per case its Clean Core result, a button for its functional spec (Spec D), a button to answer its questions and the other ticked documents; plus the attachments summary (with the estimated hours per case, like the proposal's). Generate the summary before sending the link.",
                "El documento formal agrega los anexos al final, como una propuesta pero sin inversión ni aceptación. El enlace que se envía al cliente los muestra como tarjetas: por caso su resultado Clean Core, un botón para su especificación funcional (Spec D), un botón para responder sus preguntas y los demás documentos marcados; además el resumen de anexos (con las horas estimadas por caso, como el de la propuesta). Genera el resumen antes de enviar el enlace.")}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!sel.length} onClick={() => openWithDetail("doc")}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">
            {building === "doc" ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}{L("Formal document", "Documento formal")}
          </button>
          <button type="button" disabled={!sel.length} onClick={() => openWithDetail("deck")}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">
            {building === "deck" ? <Loader2 size={14} className="animate-spin" /> : <Presentation size={14} />}{L("Presentation with charts", "Presentación con gráficos")}
          </button>
          <button type="button" disabled={!sel.length} onClick={() => (fmtResult?.files ? openSend() : setAskFormat(true))}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-[#4F6EF7] hover:bg-[#3d5bea] disabled:opacity-50">
            <Mail size={14} />{L("Send link to recipients", "Enviar enlace a destinatarios")}
          </button>
        </div>
        {/* Customer's hours format: generated per consultant for the month (one .xlsx each) */}
        <div className="rounded-xl border border-gray-200 dark:border-white/10 p-3 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <FileSpreadsheet size={15} className="text-emerald-600" />
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">{L("Hours report in the customer's format", "Reporte de horas en el formato del cliente")}</span>
          </div>
          {formats.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <select value={chosenFormat?.url ?? ""} onChange={e => setFormatUrl(e.target.value)} className="text-xs border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1.5 bg-white dark:bg-gray-900 max-w-xs">
                {formats.map(f => <option key={f.url} value={f.url}>{f.name}{f.label ? ` · ${f.label}` : ""}</option>)}
              </select>
              <select value={month ? "month" : "all"} onChange={e => setMonth(e.target.value === "all" ? "" : new Date().toISOString().slice(0, 7))} className="text-xs border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1.5 bg-white dark:bg-gray-900">
                <option value="all">{L("Whole project (all hours)", "Todo el proyecto (todas las horas)")}</option>
                <option value="month">{L("One month", "Un mes")}</option>
              </select>
              {month && <input type="month" value={month} onChange={e => setMonth(e.target.value || "")} className="text-xs border border-gray-200 dark:border-white/15 rounded-lg px-2 py-1 bg-white dark:bg-gray-900" />}
              <button type="button" disabled={!sel.length || building === "format"} onClick={generateCustomerFormat}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">
                {building === "format" ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />}{L("Generate", "Generar")}
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-gray-500">{L("No customer hours format attached to the project. If the customer has one, attach it in the project's Documents (an .xlsx labelled \"Hours report format\") and it will be offered here.",
              "El proyecto no tiene adjunto un formato de reporte de horas del cliente. Si el cliente tiene uno, adjúntalo en Documentos del proyecto (un .xlsx con la etiqueta «Formato de reporte de horas») y aparecerá aquí.")}</p>
          )}
          {fmtResult?.files && (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{L("Downloaded", "Descargado")}: {fmtResult.files.map(f => `${f.hours} h, ${f.rows} ${L("rows", "registros")} (${(f.byConsultant ?? []).map(c => `${c.consultant} ${c.hours} h`).join(", ") || f.consultant})`).join(" · ")}
              {fmtResult.files.some(f => f.path) ? ` · ${L("the e-mail and the status page will link to them while the link is valid", "el correo y la página de estatus incluirán el enlace para descargarlos mientras el enlace esté vigente")}` : ` · ${L("could not be stored: attach them to the e-mail", "no se pudieron guardar: adjúntalos al correo")}`}</p>
          )}
          {fmtResult?.empty && <p className="text-[11px] text-amber-700 dark:text-amber-300">{month ? L("No billable hours in that month for the selected cases.", "No hay horas facturables en ese mes para los casos seleccionados.") : L("No billable hours for the selected cases.", "No hay horas facturables para los casos seleccionados.")}</p>}
          {fmtResult?.error && <p className="text-[11px] text-red-600">{fmtResult.error}</p>}
          <p className="text-[10px] text-gray-400">{L("One file with the billable hours of every consultant (the whole project, as in the formal document and the presentation, or one month), in the customer's template (its sheets, styles and formulas kept). Attach it to the e-mail or send it to the customer.",
            "Un archivo con las horas facturables de todos los consultores (todo el proyecto, como en el documento formal y la presentación, o un mes), en la plantilla del cliente (se conservan sus hojas, estilos y fórmulas). Adjúntalo al correo o envíaselo al cliente.")}</p>
        </div>

        {/* Before sending the link: the customer's hours format */}
        {askFormat && (
          <div className="rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-3 space-y-2">
            {formats.length ? (
              <p className="text-sm text-amber-900 dark:text-amber-200">{L(`${customer || project.name} has its own hours report format (${chosenFormat?.name}). Generate the report of ${month ? `${monthNameEs(Number(month.split("-")[1]))} ${month.split("-")[0]}` : "the whole project"} in that format before sending the link?`,
                `${customer || project.name} tiene su propio formato de reporte de horas (${chosenFormat?.name}). ¿Generar el reporte de ${month ? `${monthNameEs(Number(month.split("-")[1]))} ${month.split("-")[0]}` : "todo el proyecto"} en ese formato antes de enviar el enlace?`)}</p>
            ) : (
              <p className="text-sm text-amber-900 dark:text-amber-200">{L("Does the customer use its own hours report format? If so, attach it in the project's Documents first so the report goes in that format.",
                "¿El cliente usa un formato propio de reporte de horas? Si es así, adjúntalo primero en Documentos del proyecto para que el reporte vaya en ese formato.")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {formats.length > 0 && (
                <button type="button" disabled={building === "format"} onClick={async () => { const ok = await generateCustomerFormat(); if (ok) { setAskFormat(false); openSend(); } }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50">
                  {building === "format" ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />}{L("Generate and continue", "Generar y continuar")}
                </button>
              )}
              <button type="button" onClick={() => { setAskFormat(false); openSend(); }} className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-300 dark:border-white/20 text-gray-700 dark:text-gray-200">
                {formats.length ? L("Continue without it", "Continuar sin generarlo") : L("No own format, continue", "No tiene formato propio, continuar")}
              </button>
              <button type="button" onClick={() => setAskFormat(false)} className="px-3 py-1.5 text-xs text-gray-500">{L("Cancel", "Cancelar")}</button>
            </div>
          </div>
        )}

        {send && (
          <QuestionsSendCard key={send.key} target={{ area: null, link: send.link, count: sel.length }} caseData={{ id: null, title: project.name }}
            L={L} lang={lang} areas={[]} settings={settings} senderName={auth.profile?.full_name ?? ""}
            ensureLink={createLink} onClose={() => setSend(null)} onDone={loadLinks}
            variant={{ table: linkCfg.table, path: linkCfg.path, rpc: linkCfg.rpc, Icon: BarChart2, loadPeople,
              buildEmail: () => statusEmail({ project, cases: sel, map, waiting, lang, note, hours, downloads: downloads(), annex: annexPayload(), senderName: auth.profile?.full_name, platformName: settings.platform_name }),
              title: isCust ? L("Send the customer status", "Enviar el estatus del cliente") : L("Send the project status", "Enviar el estatus del proyecto"),
              subtitle: L(`${sel.length} cases · ${selSum.waitingItems.length} pending on the customer`, `${sel.length} casos · ${selSum.waitingItems.length} pendientes del cliente`),
              note: L("The page shows the selected cases as they are at each visit (live), with the totals per status and the link to everything that waits for the customer. Valid for 60 days.",
                "La página muestra los casos seleccionados como estén en cada visita (en vivo), con los totales por estatus y el enlace a todo lo que espera del cliente. Vigente 60 días.") }} />
        )}

        {links.length > 0 && (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1">{L("Links for the customer", "Enlaces para el cliente")}</p>
            <div className="space-y-1">
              {links.map(l => (
                <div key={l.id} className={`flex flex-wrap items-center gap-2 text-xs rounded-lg border border-gray-100 dark:border-white/10 px-2 py-1.5 ${l.status === "revoked" ? "opacity-50" : ""}`}>
                  <Link2 size={12} className="text-gray-400" />
                  <span className="text-gray-700 dark:text-gray-200">{(l.case_ids ?? []).length} {L("cases", "casos")}</span>
                  <span className="text-gray-500">{fmtD(l.sent_at || l.created_at, es)}</span>
                  {l.status === "revoked" ? <span className="text-red-500">{L("Revoked", "Revocado")}</span>
                    : new Date(l.expires_at) < new Date() ? <span className="text-gray-500">{L("Expired", "Vencido")}</span>
                    : <span className="text-emerald-700 dark:text-emerald-300">{l.sent_at ? L("Sent", "Enviado") : L("Created, not e-mailed", "Creado, sin enviar por correo")}</span>}
                  {l.status !== "revoked" && (
                    <span className="ml-auto flex items-center gap-2">
                      <a href={`/${linkCfg.path}/${l.token}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><ExternalLink size={11} />{L("Open", "Abrir")}</a>
                      <button type="button" onClick={() => copy(l)} className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><Copy size={11} />{copied === l.id ? L("Copied", "Copiado") : L("Copy link", "Copiar enlace")}</button>
                      <button type="button" onClick={async () => {
                        // Excel reports generated in this session: the page of this link links to them too.
                        // and, with the annexes ticked, their cards (Spec D, questions, Clean Core) and the attachments summary.
                        if (downloads().length || withAnnex) await supabase.from(linkCfg.table).update({ platform: { ...(l.platform ?? {}), ...(downloads().length ? { downloads: downloads() } : {}), ...annexPayload() } }).eq("id", l.id);
                        setSend({ link: l, key: Date.now() });
                      }} className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><Mail size={11} />{L("Send", "Enviar")}</button>
                      <button type="button" onClick={() => revoke(l)} className="text-red-500 hover:underline">{L("Revoke", "Revocar")}</button>
                    </span>
                  )}
                  <RecipientsLine recipients={l.recipients} sentAt={l.sent_at} L={L} lang={lang} />
                </div>
              ))}
            </div>
          </div>
        )}
        {loadingW && <p className="text-[11px] text-gray-400 flex items-center gap-1"><Loader2 size={11} className="animate-spin" />{L("Reading what the customer has pending…", "Leyendo lo que el cliente tiene pendiente…")}</p>}
        <p className="text-[11px] text-gray-400">{L("Pending on the customer: questions sent and not answered, Clean Core results to accept, technical test reports to decide, specs to review and proposals to decide (only for cases not yet approved).",
          "Pendientes del cliente: preguntas enviadas sin responder, resultados Clean Core por aceptar, informes de pruebas técnicas por decidir, specs por revisar y propuestas por decidir (solo en casos aún no aprobados).")}</p>
      </div>
    </div>
  );
}
export default ProjectStatusTab;
