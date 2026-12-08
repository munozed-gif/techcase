// Case → Status: (1) the milestones that matter to the customer, outside the activity plan, in the compiled-context
// pipeline look; (2) the overall progress with one line per phase of the plan (moved here from the case header and the
// Activities tab); (3) the hours report for the customer: formal document and the link by e-mail (/case-hours/:token),
// with the same send card as the questions and the other reports.
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Copy, ExternalLink, FileText, Link2, Loader2, Mail, RefreshCw, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { openHtml } from "../lib/openDoc.js";
import { QuestionsSendCard } from "./QuestionsSendCard.jsx";
import { RecipientsLine } from "./CleanCoreCheckPanel.jsx";
import { loadCaseStatusData, caseMilestones, phaseProgress, caseHoursDocumentHtml, caseHoursEmail } from "../lib/caseStatus.js";

const fmtD = (d, es) => { try { return new Date(d).toLocaleDateString(es ? "es" : "en", { day: "numeric", month: "short", year: "numeric" }); } catch { return d; } };

export function CaseStatusTab({ caseData, auth, lang, activities, allActivities, timeEntries, phases, phaseLabel, blueprint, transports, testPlan, stageLabel, progressActions, milestonePct, settings }) {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState([]);
  const [send, setSend] = useState(null);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(null);
  const [busy, setBusy] = useState(null);
  const [openPhases, setOpenPhases] = useState({});

  const load = async () => {
    setLoading(true);
    try { setData(await loadCaseStatusData(caseData.id)); } catch { /* shown empty */ }
    setLoading(false);
  };
  const loadLinks = () => supabase.from("case_hours_links").select("*").eq("case_id", caseData.id).order("created_at", { ascending: false }).limit(10).then(({ data: d }) => setLinks(d ?? []));
  useEffect(() => { load(); loadLinks(); }, [caseData.id, caseData.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const milestones = useMemo(() => caseMilestones({ caseData, data, activities, blueprint, transports, testPlan, lang, stageLabel }),
    [caseData, data, activities, blueprint, transports, testPlan, lang, stageLabel]);
  const progress = useMemo(() => phaseProgress({ activities, allActivities, timeEntries, phases, labelOf: phaseLabel }), [activities, allActivities, timeEntries, phases, phaseLabel]);

  // Activities with their billable hours logged (for the document) and the billable entries.
  const actRows = (allActivities ?? activities).map(a => ({ ...a, logged: timeEntries.filter(e => e.activity_id === a.id && e.is_billable !== false).reduce((s, e) => s + (Number(e.hours) || 0), 0) }));
  async function entriesForDoc() {
    const { data: rows } = await supabase.from("time_entries").select("date, hours, description, is_billable, activity_id, users:consultant_id(full_name)").eq("case_id", caseData.id).order("date", { ascending: false });
    const title = Object.fromEntries(activities.map(a => [a.id, a.title]));
    const prevTitle = Object.fromEntries((allActivities ?? []).filter(a => !title[a.id]).map(a => [a.id, a.title]));
    return (rows ?? []).filter(e => e.is_billable !== false).map(e => ({ date: e.date, hours: e.hours, description: e.description, consultant: e.users?.full_name,
      activity: title[e.activity_id] ?? prevTitle[e.activity_id] ?? e.description, previous: !!e.activity_id && !title[e.activity_id] }));
  }
  async function context() {
    const { data: p } = caseData.project_id ? await supabase.from("projects").select("name, customer_id").eq("id", caseData.project_id).maybeSingle() : { data: null };
    const { data: cu } = p?.customer_id ? await supabase.from("customers").select("name").eq("id", p.customer_id).maybeSingle() : { data: null };
    return { project: p?.name ?? "", customer: cu?.name ?? "" };
  }
  async function openDoc() {
    setBusy("doc");
    try {
      const [ctx, entries] = await Promise.all([context(), entriesForDoc()]);
      openHtml(caseHoursDocumentHtml({ caseData, milestones, progress, activities: actRows, entries, lang, note, preparedBy: auth.profile?.full_name, ...ctx }));
    } finally { setBusy(null); }
  }
  // What the customer link shows of the case as of now: the milestones and the progress (the page recomputes the hours
  // live; it takes the phase names and colors from phaseDefs).
  const buildSnapshot = () => ({ at: new Date().toISOString(), milestones,
    phaseDefs: (phases ?? []).map(ph => ({ key: ph.key, label: phaseLabel?.(ph) ?? ph.label, color: ph.color })),
    progress: { overall: progress.overall, estHours: progress.estHours, hours: progress.hours, phases: progress.phases } });
  // Keep the links that are still valid up to date with the case: each time the tab shows a different status than the
  // one the links carry, their snapshot is refreshed (the customer sees the same as this tab).
  useEffect(() => {
    if (loading || !data || !links.length) return;
    const snap = buildSnapshot();
    const sig = x => JSON.stringify({ m: x?.milestones ?? null, d: x?.phaseDefs ?? null, p: x?.progress ?? null });
    const stale = links.filter(l => l.status !== "revoked" && new Date(l.expires_at) > new Date() && sig(l.snapshot) !== sig(snap));
    if (!stale.length) return;
    const t = setTimeout(() => {
      Promise.all(stale.map(l => supabase.from("case_hours_links").update({ snapshot: snap }).eq("id", l.id)))
        .then(() => setLinks(ls => ls.map(l => stale.some(x => x.id === l.id) ? { ...l, snapshot: snap } : l)));
    }, 1500);
    return () => clearTimeout(t);
  }, [loading, data, links, milestones, progress]); // eslint-disable-line react-hooks/exhaustive-deps

  async function createLink() {
    const snapshot = buildSnapshot();
    const { data: l, error } = await supabase.from("case_hours_links").insert({
      case_id: caseData.id, case_title: caseData.title ?? "", note: note.trim() || null, snapshot,
      platform: { name: settings?.platform_name || "Arena Solutions Platform", lang },
    }).select().single();
    if (error) throw error;
    loadLinks();
    return l;
  }
  async function revoke(l) {
    if (!window.confirm(L("Revoke this link? The customer will not be able to open it.", "¿Revocar este enlace? El cliente ya no podrá abrirlo."))) return;
    await supabase.from("case_hours_links").update({ status: "revoked" }).eq("id", l.id);
    loadLinks();
  }
  const copy = async l => { try { await navigator.clipboard.writeText(`${window.location.origin}/case-hours/${l.token}`); } catch { /* listed */ } setCopied(l.id); setTimeout(() => setCopied(null), 2500); };

  // Same look as the compiled-context pipeline.
  const icon = st => st === "ok" ? <CheckCircle2 size={14} className="text-green-500" />
    : st === "warning" ? <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />
    : st === "error" ? <XCircle size={14} className="text-red-600 dark:text-red-400" />
    : <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-gray-200 dark:border-gray-600" />;
  const pillCls = "text-[10px] font-semibold px-1.5 py-0.5 rounded-full leading-none";
  const pillTone = st => st === "ok" ? "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300"
    : st === "warning" ? "bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-300"
    : st === "error" ? "bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-300" : "bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500";
  const bg = st => st === "ok" ? "border-green-100 dark:border-green-900/40 bg-green-50/40 dark:bg-green-900/10"
    : st === "error" ? "border-red-100 dark:border-red-900/40 bg-red-50/30 dark:bg-red-900/10"
    : st === "warning" ? "border-amber-100 dark:border-amber-900/40 bg-amber-50/20 dark:bg-amber-900/10"
    : "border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800/20";

  return (
    <div className="space-y-4">
      {/* 1 · Milestones for the customer */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl p-4 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide flex-1">{L("Case milestones", "Hitos del caso")}</span>
          <span className="text-[11px] text-gray-500">{milestones.filter(m => m.status === "ok").length}/{milestones.length} {L("done", "completados")}</span>
          <button type="button" onClick={load} title={L("Refresh", "Actualizar")} className="p-1 text-gray-400 hover:text-gray-600"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button>
        </div>
        <div className="space-y-1">
          {milestones.map((r, idx) => (
            <div key={r.key} className={`rounded-lg border transition-colors ${bg(r.status)}`}>
              <div className="flex items-start gap-2.5 px-3 py-2">
                <div className="shrink-0 mt-0.5">{icon(r.status)}</div>
                <span className="shrink-0 mt-0.5 w-4 h-4 rounded-full bg-gray-100 dark:bg-gray-700 text-[9px] font-bold text-gray-500 dark:text-gray-400 flex items-center justify-center leading-none">{idx + 1}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">{r.label}</span>
                    {r.pill && <span className={`${pillCls} ${pillTone(r.status)}`}>{r.pill}</span>}
                  </div>
                  {r.detail && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug break-words">{r.detail}</p>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2 · Overall progress, one line per phase */}
      <div className="bg-gray-50 dark:bg-gray-800/60 rounded-xl p-4 space-y-3">
        <div>
          <div className="flex items-center justify-between mb-1.5 gap-3 flex-wrap">
            <span className="text-sm font-semibold text-gray-700 dark:text-gray-200">{L("Overall progress", "Progreso general")}</span>
            <div className="flex items-center gap-3 flex-wrap">{progressActions}<span className="text-lg font-bold text-blue-700 dark:text-blue-300">{progress.overall}%</span></div>
          </div>
          <div className="h-2.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><div className="h-full bg-blue-500 rounded-full transition-all" style={{ width: `${progress.overall}%` }} /></div>
          <p className="text-xs text-gray-400 mt-1">{progress.hours} h {L("of", "de")} {progress.estHours} h {L("estimated", "estimadas")}{milestonePct != null ? ` · ${L("Milestones", "Hitos")} ${milestonePct}%` : ""}</p>
        </div>
        {progress.phases.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-gray-200 dark:border-white/10">
            {progress.phases.map(p => {
              const isOpen = openPhases[p.key] ?? p.key === "development";
              return (
              <div key={p.key}>
                <button type="button" onClick={() => setOpenPhases(o => ({ ...o, [p.key]: !isOpen }))}
                  className="w-full grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3 text-left rounded-md hover:bg-gray-100 dark:hover:bg-white/5 -mx-1 px-1 py-0.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300 min-w-0">
                    <ChevronRight size={12} className={`flex-shrink-0 text-gray-400 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: p.color }} /><span className="truncate">{p.label}</span>
                  </span>
                  <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><div className="h-full rounded-full transition-all" style={{ width: `${p.pct}%`, background: p.color }} /></div>
                  <span className="text-xs text-right whitespace-nowrap"><b style={{ color: p.color }}>{p.pct}%</b>
                    <span className="text-gray-400 ml-2">{p.customer ? `${p.done}/${p.count} · ${L("customer", "cliente")}` : `${p.done}/${p.count} · ${p.hours}/${p.estHours} h`}</span></span>
                </button>
                {isOpen && (p.items?.length ?? 0) > 0 && (
                  <div className="mt-1.5 mb-2 ml-4 pl-3 border-l-2 space-y-1.5" style={{ borderColor: p.color }}>
                    {p.items.map(it => (
                      <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_5rem_auto] items-center gap-3">
                        <span className={`text-xs min-w-0 truncate ${it.previous || it.status === "cancelled" ? "text-gray-400" : "text-gray-600 dark:text-gray-300"}`} title={it.title}>
                          {it.no != null && <span className="text-gray-400 mr-1">{it.no}.</span>}{it.title}
                          {it.previous && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-gray-200 dark:bg-white/10 text-gray-500">{L("previous plan", "plan anterior")}</span>}
                        </span>
                        {it.pct != null
                          ? <div className="h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${it.pct}%`, background: p.color, opacity: 0.8 }} /></div>
                          : <span />}
                        <span className="text-[11px] text-right whitespace-nowrap text-gray-400">
                          {it.pct != null && <b className="text-gray-500 dark:text-gray-300 mr-2">{it.pct}%</b>}
                          {it.customer
                            ? (it.outcome === "passed" ? L("Passed", "Satisfactoria") : it.outcome === "needs_adjustment" ? L("Needs adjustment", "Requiere ajuste") : L("Pending", "Pendiente"))
                            : it.estHours != null ? `${it.hours}/${it.estHours} h` : `${it.hours} h`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3 · Hours report for the customer */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/10 rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Clock size={16} className="text-blue-600" />
          <p className="text-sm font-semibold text-gray-800 dark:text-white">{L("Hours report for the customer", "Informe de horas para el cliente")}</p>
        </div>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder={L("Message for the customer (optional)", "Mensaje para el cliente (opcional)")}
          className="w-full rounded-xl border border-gray-200 dark:border-white/15 bg-white dark:bg-gray-900 p-2 text-sm" />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={openDoc} disabled={!!busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-white/15 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">
            {busy === "doc" ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}{L("Formal document", "Documento formal")}
          </button>
          <button type="button" onClick={() => setSend({ key: Date.now() })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-[#4F6EF7] hover:bg-[#3d5bea]">
            <Mail size={14} />{L("Send to the customer", "Enviar al cliente")}
          </button>
        </div>
        {send && (
          <QuestionsSendCard key={send.key} target={{ area: null, link: null, count: 0 }} caseData={caseData} L={L} lang={lang} areas={[]} settings={settings}
            senderName={auth.profile?.full_name ?? ""} ensureLink={createLink} onClose={() => setSend(null)} onDone={loadLinks}
            variant={{ table: "case_hours_links", path: "case-hours", rpc: "case_hours_send", Icon: Clock,
              buildEmail: () => caseHoursEmail({ caseData, progress, milestones, lang, note, senderName: auth.profile?.full_name, platformName: settings?.platform_name }),
              title: L("Send the hours report", "Enviar el informe de horas"),
              subtitle: L(`Progress ${progress.overall}% · ${progress.hours} h of ${progress.estHours} h`, `Avance ${progress.overall} % · ${progress.hours} h de ${progress.estHours} h`),
              note: L("The page shows the hours as they are at each visit (live); the milestones as they are now. Valid for 60 days.",
                "La página muestra las horas como estén en cada visita (en vivo) y los hitos como están ahora. Vigente 60 días.") }} />
        )}
        {links.length > 0 && (
          <div className="space-y-1">
            {links.map(l => (
              <div key={l.id} className={`flex flex-wrap items-center gap-2 text-xs rounded-lg border border-gray-100 dark:border-white/10 px-2 py-1.5 ${l.status === "revoked" ? "opacity-50" : ""}`}>
                <Link2 size={12} className="text-gray-400" />
                <span className="text-gray-500">{fmtD(l.sent_at || l.created_at, es)}</span>
                {l.status === "revoked" ? <span className="text-red-500">{L("Revoked", "Revocado")}</span>
                  : <span className="text-emerald-700 dark:text-emerald-300">{l.sent_at ? L("Sent", "Enviado") : L("Created, not e-mailed", "Creado, sin enviar por correo")}</span>}
                {l.status !== "revoked" && (
                  <span className="ml-auto flex items-center gap-2">
                    <a href={`/case-hours/${l.token}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><ExternalLink size={11} />{L("Open", "Abrir")}</a>
                    <button type="button" onClick={() => copy(l)} className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><Copy size={11} />{copied === l.id ? L("Copied", "Copiado") : L("Copy link", "Copiar enlace")}</button>
                    <button type="button" onClick={() => revoke(l)} className="text-red-500 hover:underline">{L("Revoke", "Revocar")}</button>
                  </span>
                )}
                <RecipientsLine recipients={l.recipients} sentAt={l.sent_at} L={L} lang={lang} />
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-gray-400">{L("Only billable hours go to the customer. Tests run by the customer show their result, without hours.", "Al cliente solo van las horas facturables. Las pruebas que ejecuta el cliente muestran su resultado, sin horas.")}</p>
      </div>
    </div>
  );
}
export default CaseStatusTab;
