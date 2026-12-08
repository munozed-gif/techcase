// /case-hours/:token — hours report of a case for the customer (no login): the progress per phase, the milestones of
// the case, the hours per activity (estimated vs billable logged) and the time entries. The hours are live; the
// milestones are as they were when the link was sent. Same look as the other customer reports.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, BarChart2, CheckCircle2, ChevronDown, ChevronRight, Clock, ListChecks, Loader2, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { phaseProgress } from "../lib/caseStatus.js";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";

const T = {
  en: {
    title: 'Hours report', page: 'Hours report', summary: 'Summary', milestones: 'Milestones', hours: 'Hours', entries: 'Time entries',
    intro: 'Progress and hours of the case. The hours are updated on each visit while the link is valid.',
    overall: 'Overall progress', estimated: 'Estimated', logged: 'Logged', remaining: 'Remaining', perPhase: 'Progress per phase',
    activity: 'Activity', customerTests: 'Tests run by your team', customerTestsM: 'No hours: only their result.',
    passed: 'Passed', adjust: 'Needs adjustment', pending: 'Pending', customer: 'your team', nonBillable: h => `${h} h of internal work are not billed.`,
    date: 'Date', consultant: 'Consultant', noEntries: 'No hours logged yet.', asOf: d => `As of ${d}`,
    previousIn: h => `Includes ${h} h logged on a previous version of the plan, counted in their phase.`, prevTag: 'previous plan',
    notFound: 'Link not found', notFoundMsg: 'This link does not exist, was revoked or has expired.', contact: 'If you think this is a mistake, contact the team that sent you the link.',
    info: 'Case information', case: 'Case', project: 'Project', customerL: 'Customer', sapArea: 'SAP area', consultants: 'Consultant(s)',
    from: 'Sent by', sentOn: 'Sent on', validUntil: 'Link valid until', detail: 'Detail', message: 'Message from the team',
    confidential: b => `Report prepared by ${b} for the exclusive use of the recipient.`,
  },
  es: {
    title: 'Informe de horas', page: 'Informe de horas', summary: 'Resumen', milestones: 'Hitos', hours: 'Horas', entries: 'Registro de horas',
    intro: 'Avance y horas del caso. Las horas se actualizan en cada visita mientras el enlace esté vigente.',
    overall: 'Avance general', estimated: 'Estimadas', logged: 'Registradas', remaining: 'Restantes', perPhase: 'Avance por fase',
    activity: 'Actividad', customerTests: 'Pruebas que ejecuta su equipo', customerTestsM: 'Sin horas: solo su resultado.',
    passed: 'Satisfactoria', adjust: 'Requiere ajuste', pending: 'Pendiente', customer: 'su equipo', nonBillable: h => `${h} h de trabajo interno no se facturan.`,
    date: 'Fecha', consultant: 'Consultor', noEntries: 'Aún no hay horas registradas.', asOf: d => `Al ${d}`,
    previousIn: h => `Incluye ${h} h registradas en una versión anterior del plan, sumadas en su fase.`, prevTag: 'plan anterior',
    notFound: 'Enlace no encontrado', notFoundMsg: 'Este enlace no existe, fue revocado o venció.', contact: 'Si cree que es un error, contacte al equipo que le envió el enlace.',
    info: 'Información del caso', case: 'Caso', project: 'Proyecto', customerL: 'Cliente', sapArea: 'Área SAP', consultants: 'Consultor(es)',
    from: 'Enviado por', sentOn: 'Fecha de envío', validUntil: 'Enlace válido hasta', detail: 'Detalle', message: 'Mensaje del equipo',
    confidential: b => `Informe elaborado por ${b} para uso exclusivo del destinatario.`,
  },
};
const tile = "rounded-xl border border-white/15 bg-slate-700/40 p-3 shadow-sm";
const r1 = n => Math.round((Number(n) || 0) * 10) / 10;

export default function CaseHoursReportView({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [slide, setSlide] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [openPhases, setOpenPhases] = useState({});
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
    supabase.rpc('case_hours_by_token', { p_token: token }).then(({ data: d, error: e }) => {
      if (e || !d || d.expired) { setError(true); return; }
      setData(d);
    });
  }, [token]);

  const lang = (() => {
    const l = data?.platform?.lang;
    if (l && T[l]) return l;
    const nav = (typeof navigator !== 'undefined' ? navigator.language : 'es').split('-')[0];
    return T[nav] ? nav : 'es';
  })();
  const L = T[lang];
  const loc = lang === 'es' ? 'es' : 'en';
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

  const fmtD = iso => { if (!iso) return null; try { return new Date(String(iso).length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return iso; } };
  const acts = data.activities ?? [];
  const plan = acts.filter(a => !a.customer_run).sort((x, y) => (y.previous ? 1 : 0) - (x.previous ? 1 : 0) || (Number(x.no) || 0) - (Number(y.no) || 0));
  const tests = acts.filter(a => a.customer_run);
  const est = r1(plan.reduce((s, a) => s + (Number(a.est_hours) || 0), 0));
  const logged = r1(plan.reduce((s, a) => s + (Number(a.logged) || 0), 0));
  const snap = data.snapshot ?? {};
  // Progress computed live, the same way as the case's Status tab: the phases (names and colors) as the team set them,
  // the hours logged per activity (previous-plan activities included in their phase).
  const prog = (() => {
    const defs = [...(snap.phaseDefs ?? snap.progress?.phases ?? [])];
    for (const a of acts) if (a.phase && !defs.some(d => d.key === a.phase)) defs.push({ key: a.phase, label: a.phase, color: '#64748b' });
    const all = acts.map(a => ({ ...a, task_no: a.no, progress_pct: a.progress, est_hours: a.est_hours }));
    const entries = all.filter(a => Number(a.logged) > 0).map(a => ({ activity_id: a.id, hours: Number(a.logged) }));
    try { return phaseProgress({ activities: all.filter(a => !a.previous), allActivities: all, timeEntries: entries, phases: defs }); }
    catch { return snap.progress ?? {}; }
  })();
  const milestones = snap.milestones ?? [];
  const brand = data.platform?.name || 'Arena Solutions Platform';
  const daysLeft = data.expires_at ? Math.ceil((new Date(data.expires_at) - Date.now()) / 86400000) : null;
  const infoRows = [
    [L.case, data.case_title], [L.project, data.project], [L.customerL, data.customer], [L.sapArea, data.area_sap],
    [L.consultants, (data.consultants ?? []).join(', ') || null], [L.from, data.creator_name], [L.sentOn, fmtD(data.sent_at || data.created_at)],
    [L.validUntil, data.expires_at ? `${fmtD(data.expires_at)}${daysLeft !== null ? ` (${Math.max(daysLeft, 0)} d)` : ''}` : null],
  ].filter(([, v]) => v);
  const icon = st => st === 'ok' ? <CheckCircle2 size={15} className="text-green-400" /> : st === 'warning' ? <AlertTriangle size={15} className="text-amber-400" />
    : st === 'error' ? <XCircle size={15} className="text-red-400" /> : <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-slate-500" />;
  const outcome = a => a.test_outcome === 'passed' ? <span className="text-green-300">{L.passed}</span> : a.test_outcome === 'needs_adjustment' ? <span className="text-amber-300">{L.adjust}</span> : <span className="text-slate-400">{L.pending}</span>;

  const slides = [
    { id: 'summary', label: L.summary, Icon: BarChart2, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.intro}</p>
        {data.note && <div className={tile}><p className="text-[11px] uppercase tracking-wide text-slate-400 mb-1">{L.message}</p><p className="text-sm text-slate-200 whitespace-pre-wrap">{data.note}</p></div>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[[L.overall, `${prog.overall ?? 0}%`, '#4F6EF7'], [L.estimated, `${est} h`, '#60a5fa'], [L.logged, `${logged} h`, '#10b981'], [L.remaining, `${r1(Math.max(est - logged, 0))} h`, '#f59e0b']].map(([l, v, c]) => (
            <div key={l} className="rounded-xl border border-white/10 p-3" style={{ borderTop: `3px solid ${c}` }}><p className="text-2xl font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
          ))}
        </div>
        {(prog.phases ?? []).length > 0 && (
          <div className={tile}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{L.perPhase}</p>
            <div className="space-y-2">
              {prog.phases.map(p => {
                const isOpen = openPhases[p.key] ?? p.key === 'development';
                return (
                <div key={p.key}>
                  <button type="button" onClick={() => setOpenPhases(o => ({ ...o, [p.key]: !isOpen }))}
                    className="w-full grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-xs text-left rounded-md hover:bg-white/5 -mx-1 px-1 py-0.5">
                    <span className="flex items-center gap-1 text-slate-200 min-w-0">
                      <ChevronRight size={12} className={`flex-shrink-0 text-slate-500 transition-transform ${isOpen ? 'rotate-90' : ''}`} /><span className="truncate">{p.label}</span>
                    </span>
                    <span className="h-3 rounded-full bg-slate-800/60 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${p.pct}%`, background: p.color }} /></span>
                    <span className="text-slate-100 font-semibold whitespace-nowrap">{p.pct}% <span className="text-slate-500 font-normal">· {p.customer ? `${p.done}/${p.count} · ${L.customer}` : `${p.done}/${p.count} · ${p.hours}/${p.estHours} h`}</span></span>
                  </button>
                  {isOpen && (p.items?.length ?? 0) > 0 && (
                    <div className="mt-1.5 mb-2 ml-3 pl-3 border-l-2 space-y-1.5" style={{ borderColor: p.color }}>
                      {p.items.map(it => (
                        <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_4rem_auto] items-center gap-2 text-[11px]">
                          <span className={`min-w-0 truncate ${it.previous ? 'text-slate-500' : 'text-slate-300'}`} title={it.title}>
                            {it.no != null && <span className="text-slate-500 mr-1">{it.no}.</span>}{it.title}
                            {it.previous && <span className="ml-1.5 text-[10px] text-amber-300">({L.prevTag})</span>}
                          </span>
                          {it.pct != null
                            ? <span className="h-1.5 rounded-full bg-slate-800/60 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${it.pct}%`, background: p.color, opacity: 0.85 }} /></span>
                            : <span />}
                          <span className="text-right whitespace-nowrap text-slate-400">
                            {it.pct != null && <b className="text-slate-200 mr-1.5">{it.pct}%</b>}
                            {it.customer ? (it.outcome === 'passed' ? L.passed : it.outcome === 'needs_adjustment' ? L.adjust : L.pending)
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
          </div>
        )}
        {Number(data.non_billable_hours) > 0 && <p className="text-[11px] text-slate-500">{L.nonBillable(r1(data.non_billable_hours))}</p>}
        <p className="text-[11px] text-slate-500">{L.confidential(brand)}</p>
      </div>
    ) },
    { id: 'milestones', label: `${L.milestones} · ${milestones.filter(m => m.status === 'ok').length}/${milestones.length}`, Icon: ListChecks, content: (
      <div className="space-y-1.5">
        {snap.at && <p className="text-[11px] text-slate-500">{L.asOf(fmtD(snap.at))}</p>}
        {milestones.map(m => (
          <div key={m.key} className={`${tile} flex items-start gap-3`}>
            <span className="mt-0.5">{icon(m.status)}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-100">{m.label} {m.pill && <span className="ml-1 text-[11px] font-normal text-slate-400">· {m.pill}</span>}</p>
              {m.detail && <p className="text-xs text-slate-300 mt-0.5">{m.detail}</p>}
            </div>
          </div>
        ))}
      </div>
    ) },
    { id: 'hours', label: `${L.hours} · ${logged}/${est} h`, Icon: Clock, content: (
      <div className="space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-slate-400 text-left"><th className="py-1.5 pr-2">#</th><th className="py-1.5 pr-2">{L.activity}</th><th className="py-1.5 pr-2 text-right">{L.estimated}</th><th className="py-1.5 text-right">{L.logged}</th></tr></thead>
            <tbody>
              {plan.map(a => (
                <tr key={a.id} className="border-t border-white/10">
                  <td className="py-1.5 pr-2 text-slate-500">{a.no}</td><td className="py-1.5 pr-2 text-slate-200">{a.title}{a.previous && <span className="ml-1 text-[10px] text-amber-300">({L.prevTag})</span>}</td>
                  <td className="py-1.5 pr-2 text-right text-slate-300 whitespace-nowrap">{`${r1(a.est_hours)} h`}</td><td className="py-1.5 text-right text-slate-100 whitespace-nowrap">{r1(a.logged)} h</td>
                </tr>
              ))}
              <tr className="border-t border-white/15 font-bold"><td /><td className="py-1.5 text-slate-100">Total</td><td className="py-1.5 pr-2 text-right text-slate-100">{est} h</td><td className="py-1.5 text-right text-slate-100">{logged} h</td></tr>
              {Number(data.previous_plan_hours) > 0 && <tr><td /><td colSpan={3} className="pt-1.5 text-[11px] text-slate-400">{L.previousIn(r1(data.previous_plan_hours))}</td></tr>}
            </tbody>
          </table>
        </div>
        {tests.length > 0 && (
          <div className={tile}>
            <p className="text-sm font-semibold text-slate-100">{L.customerTests}</p>
            <p className="text-[11px] text-slate-400 mb-2">{L.customerTestsM}</p>
            <div className="space-y-1">{tests.map(a => <div key={a.id} className="flex items-start gap-2 text-xs"><span className="flex-1 text-slate-300">{a.title}</span>{outcome(a)}</div>)}</div>
          </div>
        )}
      </div>
    ) },
    { id: 'entries', label: `${L.entries} · ${(data.entries ?? []).length}`, Icon: Clock, content: (
      (data.entries ?? []).length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-slate-400 text-left"><th className="py-1.5 pr-2">{L.date}</th><th className="py-1.5 pr-2">{L.consultant}</th><th className="py-1.5 pr-2">{L.activity}</th><th className="py-1.5 text-right">{L.hours}</th></tr></thead>
            <tbody>{data.entries.map((e, i) => (
              <tr key={i} className="border-t border-white/10 align-top">
                <td className="py-1.5 pr-2 text-slate-400 whitespace-nowrap">{fmtD(e.date)}</td><td className="py-1.5 pr-2 text-slate-300">{e.consultant}</td>
                <td className="py-1.5 pr-2 text-slate-200">{e.activity ?? e.description}{e.previous && <span className="ml-1 text-[10px] text-amber-300">({L.prevTag})</span>}</td><td className="py-1.5 text-right text-slate-100 whitespace-nowrap">{r1(e.hours)} h</td>
              </tr>))}</tbody>
          </table>
        </div>
      ) : <p className="text-sm text-slate-400">{L.noEntries}</p>
    ) },
  ];
  const cardH = Math.max(320, mainH - 24);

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
                <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{L.title} — {data.case_title}</h1>
                <p className="text-xs text-slate-400 truncate">{data.project ?? ''}{data.creator_name ? ` · ${L.from} ${data.creator_name}` : ''}</p>
              </div>
              <span className="hidden sm:inline rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap bg-[#4F6EF7]/15 text-blue-300">{prog.overall ?? 0}% · {logged}/{est} h</span>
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
