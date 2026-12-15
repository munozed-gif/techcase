// /project-status/:token — project status for the customer (no login): totals per status of the selected cases,
// their detail, and what the team waits for from the customer, each with its link (questions to answer, Clean Core
// result to accept, technical tests report, spec review, proposal). Live: the cases as they are at each visit.
// Same look as the questions link, the technical tests report and the Clean Core report.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, BarChart2, Download, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, FileSpreadsheet, FileText, FolderOpen, Hourglass, ListChecks, Loader2, MessageSquare, Paperclip, ScrollText } from "lucide-react";
import { docLinkClick, openHtml } from "../lib/openDoc.js";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";
import { CasePhaseBreakdown } from "../components/CasePhaseBreakdown.jsx";
import { xlsxToHtmlSheets } from "../lib/xlsxPreview.js";
import { stageOf, summarize, waitingText, WAITING_KINDS, priorityLabel, hoursSummary } from "../lib/projectStatus.js";

const T = {
  en: {
    title: 'Project status', page: 'Project status', summary: 'Summary', cases: 'Cases', pending: 'Pending on your side',
    intro: 'Status of the cases of the project as they are now. The page updates on each visit while the link is valid.',
    total: 'Cases', done: 'Finished', active: 'In progress', toApprove: 'To approve', waiting: 'Pending on your side', byStatus: 'Cases by status',
    noPending: 'Nothing is pending on your side right now. Thank you.', pendingIntro: 'To move forward we are waiting for the following. Open each item to complete it.',
    open: 'Open', since: 'since', until: 'valid until', consultants: 'Consultant(s)', due: 'Due date', priority: 'Priority', updated: 'Updated', noConsultant: 'Not assigned yet',
    notFound: 'Link not found', notFoundMsg: 'This link does not exist, was revoked or has expired.', contact: 'If you think this is a mistake, contact the team that sent you the link.',
    info: 'Project information', project: 'Project', customer: 'Customer', from: 'Sent by', sentOn: 'Sent on', validUntil: 'Link valid until', detail: 'Detail',
    message: 'Message from the team', confidential: b => `Report prepared by ${b} for the exclusive use of the recipient.`, waitingFor: 'Waiting for you',
  },
  es: {
    title: 'Estatus del proyecto', page: 'Estatus del proyecto', summary: 'Resumen', cases: 'Casos', pending: 'Pendientes de su parte',
    intro: 'Estatus de los casos del proyecto tal como están ahora. La página se actualiza en cada visita mientras el enlace esté vigente.',
    total: 'Casos', done: 'Terminados', active: 'En curso', toApprove: 'Por aprobar', waiting: 'Pendientes de su parte', byStatus: 'Casos por estatus',
    noPending: 'No hay nada pendiente de su parte en este momento. Gracias.', pendingIntro: 'Para avanzar esperamos lo siguiente. Abra cada punto para completarlo.',
    open: 'Abrir', since: 'desde', until: 'vigente hasta', consultants: 'Consultor(es)', due: 'Fecha compromiso', priority: 'Prioridad', updated: 'Actualizado', noConsultant: 'Aún sin asignar',
    notFound: 'Enlace no encontrado', notFoundMsg: 'Este enlace no existe, fue revocado o venció.', contact: 'Si cree que es un error, contacte al equipo que le envió el enlace.',
    info: 'Información del proyecto', project: 'Proyecto', customer: 'Cliente', from: 'Enviado por', sentOn: 'Fecha de envío', validUntil: 'Enlace válido hasta', detail: 'Detalle',
    message: 'Mensaje del equipo', confidential: b => `Informe elaborado por ${b} para uso exclusivo del destinatario.`, waitingFor: 'Esperando por ustedes',
  },
};
// Customer status (/customer-status/:token): the same page over all the projects of a customer.
const TC = {
  en: { title: 'Customer status', page: 'Customer status', intro: 'Status of your cases across all your projects as they are now. The page updates on each visit while the link is valid.',
        info: 'Customer information', projects: 'Projects' },
  es: { title: 'Estatus del cliente', page: 'Estatus del cliente', intro: 'Estatus de sus casos en todos sus proyectos tal como están ahora. La página se actualiza en cada visita mientras el enlace esté vigente.',
        info: 'Información del cliente', projects: 'Proyectos' },
};
const tile = "rounded-xl border border-white/15 bg-slate-700/40 p-3 shadow-sm";

// The customer's hours report (an .xlsx of the link) shown as a page, with its download in the customer's format.
const XP_CSS = `.xp-wrap{background:#ffffff !important}.arena-dark .xp-wrap{background:#0f172a !important;border:1px solid rgba(255,255,255,.1)}
.xp{border-collapse:collapse;font:12px/1.35 Calibri,'Segoe UI',system-ui,sans-serif;table-layout:fixed}
.xp td{border:1px solid #e5e7eb !important;padding:3px 6px;vertical-align:middle;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;background:transparent !important;color:#111827 !important}
.arena-dark .xp td{border-color:rgba(255,255,255,.1) !important;color:#e2e8f0 !important}
.xp td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.xp td.b{font-weight:700}
.xp td.th,.arena-dark .xp td.th{background:#1f3a68 !important;color:#fff !important;font-weight:700;border-color:#1f3a68 !important}
.xp tr:nth-child(even) td.td{background:#f3f6fb !important}.arena-dark .xp tr:nth-child(even) td.td{background:rgba(255,255,255,.05) !important}
.xp td.h{font-size:16px;font-weight:700;color:#1f3a68 !important;text-align:center}.arena-dark .xp td.h{color:#93c5fd !important}`;
function HoursReport({ downloads, fileUrl, customer, es }) {
  const [idx, setIdx] = useState(0);
  const [state, setState] = useState({});
  const [tab, setTab] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ loading: true }); setTab(0);
    (async () => {
      const r = await fetch(`${fileUrl(idx)}&mode=url`);
      if (!r.ok) throw new Error(es ? 'El archivo ya no está disponible.' : 'The file is no longer available.');
      const { url } = await r.json();
      const f = await fetch(url);
      if (!f.ok) throw new Error(es ? 'No se pudo leer el archivo.' : 'Could not read the file.');
      return xlsxToHtmlSheets(await f.arrayBuffer());
    })().then(sheets => alive && setState({ sheets }), e => alive && setState({ error: e?.message ?? String(e) }));
    return () => { alive = false; };
  }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = downloads[idx];
  return (
    <div className="space-y-3">
      <style>{XP_CSS}</style>
      <div className="flex flex-wrap items-center gap-2">
        {downloads.length > 1 ? (
          <select value={idx} onChange={e => setIdx(Number(e.target.value))} className="text-sm rounded-lg border border-white/15 bg-slate-800 px-2 py-1.5 text-slate-100 max-w-full">
            {downloads.map((x, i) => <option key={i} value={i}>{x.name}</option>)}
          </select>
        ) : <p className="text-sm font-semibold text-slate-100 break-all flex items-center gap-2"><FileSpreadsheet size={16} className="text-emerald-300 flex-shrink-0" />{d.name}</p>}
        <a href={fileUrl(idx)} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700">
          <Download size={14} />{es ? `Descargar en formato ${customer || 'del cliente'} (.xlsx)` : `Download in ${customer || 'your'} format (.xlsx)`}</a>
      </div>
      {state.loading && <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={14} className="animate-spin" />{es ? 'Cargando el reporte…' : 'Loading the report…'}</div>}
      {state.error && <p className="text-sm text-amber-300">{state.error}</p>}
      {state.sheets && (
        <>
          {state.sheets.length > 1 && (
            <div className="flex gap-1">
              {state.sheets.map((s, i) => (
                <button key={s.name} type="button" onClick={() => setTab(i)}
                  className={`text-xs font-semibold rounded-full px-3 py-1 border ${i === tab ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-white/15 text-slate-300 hover:bg-white/5'}`}>{s.name}</button>
              ))}
            </div>
          )}
          <div className="xp-wrap rounded-xl p-3 overflow-auto" style={{ maxHeight: '70vh' }}
            dangerouslySetInnerHTML={{ __html: state.sheets[tab]?.html ?? '' }} />
          <p className="text-[11px] text-slate-500">{es ? 'Vista del archivo tal como se genera en su formato. Para guardarlo, use Descargar.' : 'View of the file as generated in your format. Use Download to save it.'}</p>
        </>
      )}
    </div>
  );
}

export default function ProjectStatusView({ token, scope = 'project' }) {
  const isCust = scope === 'customer';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [slide, setSlide] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [openProj, setOpenProj] = useState({});
  // Excel reports of the link: downloaded through the function, only while the link is valid.
  const fileUrl = i => `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/status-report-file?t=${encodeURIComponent(token)}&i=${i}`;
  const [openCase, setOpenCase] = useState({});
  const dark = usePublicTheme(true);
  const mainRef = useRef(null);
  const [mainH, setMainH] = useState(600);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setMainH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    supabase.rpc(isCust ? 'customer_status_by_token' : 'project_status_by_token', { p_token: token }).then(({ data: d, error: e }) => {
      if (e || !d || d.expired) { setError(true); return; }
      setData(d);
      // From the e-mail: ?download=<i> starts that file's download.
      const di = new URLSearchParams(window.location.search).get('download');
      if (di != null && /^\d+$/.test(di) && d.platform?.downloads?.[Number(di)]) window.location.href = fileUrl(Number(di));
    });
  }, [token]);

  const lang = (() => {
    const l = data?.platform?.lang;
    if (l && T[l]) return l;
    const nav = (typeof navigator !== 'undefined' ? navigator.language : 'es').split('-')[0];
    return T[nav] ? nav : 'es';
  })();
  const L = isCust ? { ...T[lang], ...TC[lang] } : T[lang];
  const es = lang === 'es';
  const loc = es ? 'es' : 'en';
  const shell = { ...(dark ? BG : BG_LIGHT), height: '100dvh', overflow: 'hidden', display: 'flex' };

  if (error) return (
    <div className={dark ? 'arena-dark' : 'tr-light'} style={{ ...shell, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      {!dark && <style>{LIGHT_CSS}</style>}
      <div className="text-center max-w-sm">
        <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center mx-auto mb-4"><AlertCircle size={24} className="text-red-400" /></div>
        <h2 className="text-lg font-bold mb-2">{L.notFound}</h2>
        <p className="text-slate-400 text-sm">{L.notFoundMsg}</p>
        <p className="text-slate-500 text-xs mt-3">{L.contact}</p>
      </div>
    </div>
  );
  if (!data) return <div style={{ ...shell, alignItems: 'center', justifyContent: 'center' }}><Loader2 className="animate-spin text-slate-400" /></div>;

  const map = data.platform?.stages ?? {};
  const cases = (data.cases ?? []).slice().sort((a, b) => stageOf(map, a.status).order - stageOf(map, b.status).order || String(a.title).localeCompare(String(b.title)));
  const s = summarize(cases, map);
  const hs = hoursSummary(cases, map, null, c => c.project_name || data.project?.name || '');
  const H = lang === 'es'
    ? { title: 'Horas y avance', logged: 'Horas registradas', est: 'Horas estimadas', pct: 'Avance', project: 'Proyecto', cases: 'Casos', done: 'Terminados', active: 'En curso', hours: 'Horas',
        note: 'Horas facturables registradas en las actividades del plan de cada caso (incluye versiones anteriores del plan). Las pruebas que ejecuta su equipo no llevan horas.' }
    : { title: 'Hours and progress', logged: 'Hours logged', est: 'Hours estimated', pct: 'Progress', project: 'Project', cases: 'Cases', done: 'Finished', active: 'In progress', hours: 'Hours',
        note: 'Billable hours logged on the plan activities of each case (including earlier versions of the plan). Tests run by your team carry no hours.' };
  const pct = n => (s.total ? Math.round((n / s.total) * 100) : 0);
  const max = Math.max(1, ...s.byStatus.map(b => b.count));
  const brand = data.platform?.name || 'Arena Solutions Platform';
  const fmtD = iso => { if (!iso) return null; try { return new Date(String(iso).length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return iso; } };
  const daysLeft = data.expires_at ? Math.ceil((new Date(data.expires_at) - Date.now()) / 86400000) : null;
  const infoRows = [
    ...(isCust ? [[L.customer, data.project?.customer], [L.projects, (data.project?.projects ?? []).join(', ') || null]]
      : [[L.project, data.project?.name], [L.customer, data.project?.customer]]),
    [L.total, String(s.total)],
    [L.from, data.creator_name], [L.sentOn, fmtD(data.sent_at || data.created_at)],
    [L.validUntil, data.expires_at ? `${fmtD(data.expires_at)}${daysLeft !== null ? ` (${Math.max(daysLeft, 0)} d)` : ''}` : null],
  ].filter(([, v]) => v);
  const pill = st => <span className="text-[10px] font-bold rounded-full px-2 py-0.5 border whitespace-nowrap" style={{ color: st.color, borderColor: `${st.color}66`, background: `${st.color}1f` }}>{st.label}</span>;
  const waitLink = (w, c) => (
    <a key={`${w.kind}:${w.token}`} href={`/${WAITING_KINDS[w.kind]?.path}/${w.token}`} target="_blank" rel="noreferrer"
      className="flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 hover:bg-amber-500/15 transition">
      <Hourglass size={16} className="text-amber-300 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        {c && <span className="block text-xs text-slate-400 truncate">{c.title}{c.project_name ? ` · ${c.project_name}` : ''}</span>}
        <span className="block text-sm font-semibold text-slate-100">{waitingText(w, es)}</span>
        <span className="block text-[11px] text-slate-400">{L.since} {fmtD(w.since)}{w.expires_at ? ` · ${L.until} ${fmtD(w.expires_at)}` : ''}</span>
      </span>
      <span className="text-xs font-semibold text-blue-300 inline-flex items-center gap-1 flex-shrink-0">{L.open}<ExternalLink size={12} /></span>
    </a>
  );

  const annexCases = data.platform?.annex?.cases ?? [];
  const A = lang === 'es' ? {
    title: 'Anexos', summary: 'resumen técnico', intro: 'Por caso: el resultado Clean Core, la especificación funcional y las preguntas que necesitamos que respondan. Mientras tanto el análisis trabaja con los supuestos indicados; sus respuestas los confirman o los ajustan.',
    summaryT: 'Resumen técnico de los casos', summaryS: 'Objetivo, alcance, qué se construye y horas estimadas por caso', pdf: 'Descargar PDF',
    level: 'nivel', levelU: 'Nivel', requested: 'solicitado', complies: 'cumple', notComplies: 'no cumple el nivel solicitado', alternatives: 'Alternativas',
    openQ: n => `${n} preguntas pendientes`, noQ: 'Sin preguntas pendientes', specD: 'Especificación funcional', specDS: 'Documento para revisión del cliente',
    noSpecD: 'Especificación funcional aún no disponible', answer: 'Responder preguntas', noQLink: 'El enlace para responder se enviará por separado',
    prelim: 'Estimación preliminar: se ajusta al responder las preguntas.', docs: 'Otros documentos',
  } : {
    title: 'Annexes', summary: 'technical summary', intro: 'By case: the Clean Core result, the functional specification and the questions we need you to answer. Meanwhile the analysis works on the assumptions shown; your answers confirm or adjust them.',
    summaryT: 'Technical summary of the cases', summaryS: 'Objective, scope, what is built and estimated hours per case', pdf: 'Download PDF',
    level: 'level', levelU: 'Level', requested: 'requested', complies: 'complies', notComplies: 'does not meet the requested level', alternatives: 'Alternatives',
    openQ: n => `${n} open questions`, noQ: 'No open questions', specD: 'Functional specification', specDS: 'Document for the customer review',
    noSpecD: 'Functional specification not available yet', answer: 'Answer the questions', noQLink: 'The link to answer will be sent separately',
    prelim: 'Preliminary estimate: adjusted once the questions are answered.', docs: 'Other documents',
  };
  const slides = [
    { id: 'summary', label: L.summary, Icon: BarChart2, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.intro}</p>
        {data.note && <div className={tile}><p className="text-[11px] uppercase tracking-wide text-slate-400 mb-1">{L.message}</p><p className="text-sm text-slate-200 whitespace-pre-wrap">{data.note}</p></div>}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[[L.total, s.total, '#4F6EF7'], [L.done, s.done, '#10b981'], [L.active, s.active, '#60a5fa'], [L.toApprove, s.toApprove, '#C9922A'], [L.waiting, s.waitingItems.length, '#f59e0b']].map(([l, v, c]) => (
            <div key={l} className="rounded-xl border border-white/10 p-3" style={{ borderTop: `3px solid ${c}` }}><p className="text-2xl font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
          ))}
        </div>
        {(data.platform?.downloads ?? []).length > 0 && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300 mb-1.5">{lang === 'es' ? 'Reporte de horas en su formato' : 'Hours report in your format'}</p>
            <div className="space-y-1">
              {data.platform.downloads.map((d, i) => (
                <a key={i} href={fileUrl(i)} className="flex items-center gap-2 text-sm text-emerald-200 hover:underline"><Download size={14} />{d.name}</a>
              ))}
            </div>
          </div>
        )}
        {hs.withPlan > 0 && (
          <div className={tile}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{H.title}</p>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {[[H.logged, `${hs.hours} h`, '#10b981'], [H.est, `${hs.est} h`, '#60a5fa'], [H.pct, `${hs.pct}%`, '#4F6EF7']].map(([l, v, c]) => (
                <div key={l} className="rounded-lg border border-white/10 p-2" style={{ borderTop: `3px solid ${c}` }}><p className="text-xl font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-400"><th className="py-1 pr-2">{H.project}</th><th className="py-1 px-1 text-right">{H.cases}</th><th className="py-1 px-1 text-right">{H.done}</th><th className="py-1 px-1 text-right">{H.active}</th><th className="py-1 px-1 text-right">{H.hours}</th><th className="py-1 pl-2 w-28">{H.pct}</th></tr></thead>
                <tbody>{hs.byProject.map(g => (
                  <tr key={g.name} className="border-t border-white/10 text-slate-200">
                    <td className="py-1.5 pr-2">{g.name}</td><td className="py-1.5 px-1 text-right">{g.cases}</td><td className="py-1.5 px-1 text-right">{g.done}</td><td className="py-1.5 px-1 text-right">{g.active}</td>
                    <td className="py-1.5 px-1 text-right whitespace-nowrap">{g.hours} / {g.est} h</td>
                    <td className="py-1.5 pl-2"><span className="flex items-center gap-1.5"><span className="flex-1 h-1.5 rounded-full bg-slate-800/60 overflow-hidden"><span className="block h-full rounded-full bg-[#4F6EF7]" style={{ width: `${g.pct}%` }} /></span><b>{g.pct}%</b></span></td>
                  </tr>))}</tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-500 mt-1.5">{H.note}</p>
          </div>
        )}
        <div className={tile}>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{L.byStatus}</p>
          <div className="space-y-2">
            {s.byStatus.map(b => (
              <div key={b.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-xs">
                <span className="text-slate-200 truncate">{b.label}</span>
                <span className="h-3 rounded-full bg-slate-800/60 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${(b.count / max) * 100}%`, background: b.color }} /></span>
                <span className="text-slate-100 font-semibold">{b.count} <span className="text-slate-500 font-normal">· {pct(b.count)}%</span></span>
              </div>
            ))}
          </div>
        </div>
        {annexCases.length > 0 && (
          <button type="button" onClick={() => setSlide('annex')} className="w-full text-left rounded-xl border border-[#4F6EF7]/50 bg-[#4F6EF7]/10 px-3 py-2 text-sm text-blue-200 font-semibold inline-flex items-center gap-2">
            <Paperclip size={15} />{A.title} · {annexCases.length} {L.cases.toLowerCase()}{data.platform?.summary_html ? ` · ${A.summary}` : ''}<ChevronRight size={14} className="ml-auto" />
          </button>
        )}
        {s.waitingItems.length > 0 && (
          <button type="button" onClick={() => setSlide('pending')} className="w-full text-left rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300 font-semibold inline-flex items-center gap-2">
            <Hourglass size={15} />{s.waitingItems.length} {L.waiting.toLowerCase()} · {s.waitingCases} {L.cases.toLowerCase()}<ChevronRight size={14} className="ml-auto" />
          </button>
        )}
        <p className="text-[11px] text-slate-500">{L.confidential(data.platform?.partner || brand)}</p>
      </div>
    ) },
    { id: 'cases', label: `${L.cases} · ${s.total}`, Icon: ListChecks, content: (
      // Per project (collapsible) its cases with their status; each case (collapsible) shows what waits for you and
      // the progress per phase with the detail of its activities and hours.
      <div className="space-y-2">
        {hs.byProject.map(g => {
          const list = cases.filter(c => (c.project_name || data.project?.name || '—') === g.name);
          const pOpen = openProj[g.name] ?? hs.byProject.length === 1;
          return (
            <div key={g.name} className={tile}>
              <button type="button" onClick={() => setOpenProj(o => ({ ...o, [g.name]: !pOpen }))} className="w-full text-left">
                <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                  <ChevronRight size={14} className={`flex-shrink-0 text-slate-400 transition-transform ${pOpen ? 'rotate-90' : ''}`} /><span className="flex-1 min-w-0 truncate">{g.name}</span>
                  <span className="text-xs font-normal text-slate-300 whitespace-nowrap">{g.hours} / {g.est} h · <b>{g.pct}%</b></span>
                </span>
                <span className="flex items-center gap-2 mt-1 ml-5">
                  <span className="flex-1 h-1.5 rounded-full bg-slate-800/60 overflow-hidden"><span className="block h-full rounded-full bg-[#4F6EF7]" style={{ width: `${g.pct}%` }} /></span>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">{g.cases} {H.cases.toLowerCase()} · {g.done} {H.done.toLowerCase()} · {g.active} {H.active.toLowerCase()}</span>
                </span>
              </button>
              {pOpen && (
                <div className="mt-2 space-y-1">
                  {list.map(c => {
                    const st = stageOf(map, c.status);
                    const cOpen = !!openCase[c.id];
                    const nw = (c.waiting ?? []).length;
                    return (
                      <div key={c.id} className="rounded-lg border border-white/10 bg-slate-900/30">
                        <button type="button" onClick={() => setOpenCase(o => ({ ...o, [c.id]: !cOpen }))} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left">
                          <ChevronRight size={13} className={`flex-shrink-0 text-slate-500 transition-transform ${cOpen ? 'rotate-90' : ''}`} />
                          <span className="flex-1 min-w-0 text-sm text-slate-100 break-words">{c.title}</span>
                          {nw > 0 && <span className="text-[10px] font-semibold rounded-full px-1.5 py-0.5 bg-amber-500/15 text-amber-300 inline-flex items-center gap-1"><Hourglass size={10} />{nw}</span>}
                          {pill(st)}
                        </button>
                        {cOpen && (
                          <div className="px-3 pb-3 pt-1 space-y-2">
                            {nw > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-[10px] uppercase tracking-wide text-amber-300 font-semibold">{L.waitingFor}</p>
                                {c.waiting.map(w => waitLink(w, null))}
                              </div>
                            )}
                            <CasePhaseBreakdown theme="public" es={es} est={c.hours?.est}
                              load={() => supabase.rpc('status_case_activities_by_token', { p_token: token, p_case: c.id }).then(({ data: d, error: e }) => { if (e) throw e; return d ?? []; })} />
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
      </div>
    ) },
    { id: 'pending', label: `${L.pending} · ${s.waitingItems.length}`, Icon: Hourglass, content: (
      <div className="space-y-2">
        {s.waitingItems.length ? <p className="text-sm text-slate-300">{L.pendingIntro}</p>
          : <div className="rounded-xl border border-green-500/40 bg-green-500/10 p-3 flex items-start gap-2"><CheckCircle2 size={18} className="text-green-400 flex-shrink-0" /><p className="text-sm text-green-300">{L.noPending}</p></div>}
        {s.waitingItems.map(w => waitLink(w, w.case))}
      </div>
    ) },
    ...((data.platform?.downloads ?? []).length ? [{ id: 'hours', label: lang === 'es' ? 'Reporte de horas' : 'Hours report', Icon: FileSpreadsheet, content: (
      <HoursReport downloads={data.platform.downloads} fileUrl={fileUrl} customer={data.project?.customer} es={lang === 'es'} />
    ) }] : []),
    ...(annexCases.length || data.platform?.summary_html ? [{ id: 'annex', label: A.title, Icon: Paperclip, content: (
      // Like the proposal's attachments: the technical summary, then one card per case with its Clean Core result
      // (non-technical), a button for its functional spec (Spec D), a button to answer its questions and its documents.
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{A.intro}</p>
        {data.platform?.summary_html && (
          <div className={`${tile} flex flex-wrap items-center gap-3`}>
            <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(79,110,247,.18)', color: '#A5B4FC' }}><ScrollText size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-100">{A.summaryT}</span><span className="block text-[11px] text-slate-400">{A.summaryS}</span></span>
            <button type="button" onClick={() => openHtml(data.platform.summary_html)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white border border-white/20 hover:bg-white/10"><ExternalLink size={13} />{L.open}</button>
            <button type="button" onClick={() => openHtml(data.platform.summary_html, { print: true })} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#4F6EF7] hover:bg-[#3d5bea]"><Download size={13} />{A.pdf}</button>
          </div>
        )}
        {annexCases.map(c => {
          const cc = c.info?.clean_core;
          const ok = cc ? (cc.complies === true || cc.complies === 'yes' ? true : cc.complies === false || cc.complies === 'no' ? false : null) : null;
          const nq = Number(c.open_questions ?? c.info?.open_questions ?? 0);
          return (
            <div key={c.id ?? c.title} className={tile}>
              <p className="text-sm font-semibold text-slate-100 break-words">{c.title}</p>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                {cc && (
                  <span className="text-xs font-semibold rounded-full px-2.5 py-1"
                    style={ok === false ? { background: 'rgba(245,158,11,.15)', color: '#FCD34D', border: '1px solid rgba(245,158,11,.35)' }
                      : { background: 'rgba(16,185,129,.15)', color: '#6EE7B7', border: '1px solid rgba(16,185,129,.35)' }}>
                    Clean Core: {A.level} {cc.level}{cc.requested_level ? ` (${A.requested} ${cc.requested_level})` : ''}{ok === true ? ` · ${A.complies}` : ok === false ? ` · ${A.notComplies}` : ''}
                  </span>
                )}
                <span className="text-xs font-semibold rounded-full px-2.5 py-1"
                  style={nq > 0 ? { background: 'rgba(79,110,247,.15)', color: '#A5B4FC', border: '1px solid rgba(79,110,247,.35)' } : { background: 'rgba(255,255,255,.06)', color: '#D1D5DB', border: '1px solid rgba(255,255,255,.15)' }}>
                  {nq > 0 ? A.openQ(nq) : A.noQ}
                </span>
              </div>
              {cc?.summary && <p className="text-xs text-slate-300 mt-2 leading-relaxed">{cc.summary}</p>}
              {cc?.alternatives?.length > 0 && (
                <div className="mt-2">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">{A.alternatives}</div>
                  <ul className="mt-1 space-y-0.5">{cc.alternatives.map((x, i) => <li key={i} className="text-xs text-slate-300">{x.level ? `${A.levelU} ${x.level}: ` : ''}{x.title}</li>)}</ul>
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-2 mt-3">
                {c.spec_d ? (
                  <a href={c.spec_d.file_url} onClick={docLinkClick(c.spec_d.file_url, c.spec_d.file_name)} target="_blank" rel="noreferrer"
                    className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-white/10 transition" style={{ border: '1px solid rgba(79,110,247,.45)', background: 'rgba(79,110,247,.1)' }}>
                    <span className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(79,110,247,.2)', color: '#A5B4FC' }}><FileText size={18} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">{A.specD}</span><span className="block text-[11px] text-slate-400">{A.specDS}</span></span>
                    <span className="text-xs font-semibold text-blue-300 flex-shrink-0">{L.open} →</span>
                  </a>
                ) : <div className="rounded-xl p-2.5 text-xs text-slate-500" style={{ border: '1px dashed rgba(255,255,255,.15)' }}>{A.noSpecD}</div>}
                {nq > 0 && c.q_token ? (
                  <a href={`/questions/${c.q_token}`} target="_blank" rel="noreferrer"
                    className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-amber-500/15 transition" style={{ border: '1px solid rgba(245,158,11,.45)', background: 'rgba(245,158,11,.1)' }}>
                    <span className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(245,158,11,.2)', color: '#FCD34D' }}><MessageSquare size={18} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">{A.answer}</span><span className="block text-[11px] text-slate-400">{A.openQ(nq)}</span></span>
                    <span className="text-xs font-semibold text-amber-300 flex-shrink-0">{L.open} →</span>
                  </a>
                ) : nq > 0 ? <div className="rounded-xl p-2.5 text-xs text-slate-500" style={{ border: '1px dashed rgba(255,255,255,.15)' }}>{A.noQLink}</div> : null}
              </div>
              {nq > 0 && <p className="text-[11px] text-slate-500 mt-2">{A.prelim}</p>}
              {(c.files ?? []).length > 0 && (
                <div className="mt-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500 mb-1">{A.docs}</div>
                  <div className="space-y-1">
                    {c.files.map(f => (
                      <a key={f.file_url} href={f.file_url} onClick={docLinkClick(f.file_url, f.file_name)} target="_blank" rel="noreferrer" title={f.file_name}
                        className="flex items-center gap-2 text-xs text-blue-300 hover:underline break-all"><Paperclip size={12} className="flex-shrink-0" />{String(f.file_name ?? '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ').trim()}</a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    ) }] : []),
  ];
  // The section pills sit above the cards inside <main>: discount them so the card ends inside the visible area.
  const cardH = Math.max(320, mainH - 64);

  return (
    <div className={dark ? 'arena-dark' : 'tr-light'} style={shell}>
      {!dark && <style>{LIGHT_CSS}</style>}
      <aside className="tr-dark arena-dark hidden sm:flex flex-col w-56 lg:w-64 flex-shrink-0 border-r border-white/10 text-white" style={SIDEBAR_BG}>
        <div className="py-5 px-4 border-b border-blue-900 flex flex-col items-center gap-2 flex-shrink-0">
          <NovaLogo size={80} />
          <div className="text-center">
            <div className="font-bold text-sm">
              {(() => { const parts = String(brand).split(' ');
                return parts.length > 1 ? <><span style={{ color: '#4F6EF7' }}>{parts[0]}</span> <span className="text-white">{parts.slice(1).join(' ')}<Tm /></span></> : <span style={{ color: '#4F6EF7' }}>{parts[0]}<Tm /></span>; })()}
            </div>
            <div className="text-xs text-blue-300">{L.page}</div>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{L.info}</p>
          <div className="space-y-2.5 text-sm">
            {infoRows.map(([l, v]) => (
              <div key={l}><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span><span className="block break-words text-slate-100">{v}</span></div>
            ))}
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="flex-shrink-0 border-b border-white/10 bg-[#0B0F1A]/95">
          <div className="px-4 sm:px-[72px] pt-3 pb-2">
            <div className="flex items-center gap-3">
              <div className="sm:hidden" style={{ position: 'relative', zIndex: 0, isolation: 'isolate' }}><NovaLandingMark size={36} /></div>
              <div className="min-w-0 flex-1">
                <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{L.title} — {data.project?.name}</h1>
                <p className="text-xs text-slate-400 truncate">{data.project?.customer ? `${data.project.customer} · ` : ''}{s.total} {L.cases.toLowerCase()}{data.creator_name ? ` · ${L.from} ${data.creator_name}` : ''}</p>
              </div>
              <span className={`hidden sm:inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${s.waitingItems.length ? 'bg-amber-500/15 text-amber-300' : 'bg-green-500/15 text-green-300'}`}>
                {s.waitingItems.length ? <><Hourglass size={12} />{s.waitingItems.length} {L.waiting.toLowerCase()}</> : <><FolderOpen size={12} />{pct(s.done)}% {L.done.toLowerCase()}</>}</span>
              <button type="button" onClick={() => setShowInfo(v => !v)} className="sm:hidden text-xs text-blue-300 flex items-center gap-1">
                {showInfo ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{L.detail}</button>
            </div>
            <div className={`${showInfo ? 'grid' : 'hidden'} sm:hidden grid-cols-2 gap-x-4 gap-y-1.5 mt-2 text-xs`}>
              {infoRows.map(([l, v]) => (
                <div key={l} className="min-w-0"><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span><span className="text-slate-100 block break-words">{v}</span></div>
              ))}
            </div>
          </div>
        </header>

        <main ref={mainRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto sm:overflow-hidden pt-3">
          <div className="px-2 sm:px-3">
            <CardCarousel slides={slides} active={slide ?? 'summary'} onActiveChange={setSlide} height={cardH} />
          </div>
        </main>
      </div>
    </div>
  );
}
