// /case-hours/:token — status of a case for the customer (no login): the progress per phase against the hours of the
// approved proposal (only billable hours, no amounts), the milestones of the case (clicking one opens its tab), the
// questions to the customer by category, the functional view of the process, the activity detail inside each phase and
// the test scenarios / Basis activities the customer's team does. Hours, questions and process are live; the milestones
// are as they were when the link was sent or refreshed. Same look as the other customer reports.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, BarChart2, CheckCircle2, ChevronDown, ChevronRight, HelpCircle, ListChecks, Loader2, Workflow, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { phaseProgress } from "../lib/caseStatus.js";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";
import { Fold } from "../components/ReportFold.jsx";
import { qAreaName } from "../lib/questions.js";

const T = {
  en: {
    title: 'Case status', page: 'Case status', summary: 'Summary', milestones: 'Milestones', hours: 'Hours', entries: 'Time entries',
    intro: 'Progress, milestones, questions and process of the case. It is updated on each visit while the link is valid.',
    overall: 'Overall progress', estimated: 'Estimated', approved: 'Approved', logged: 'Logged', remaining: 'Remaining', perPhase: 'Progress per phase',
    questions: 'Questions', questionsM: 'Questions we asked about your requirement, by category, with your answer or the assumption agreed.',
    qAnswered: 'Answered', qAssumed: 'Assumption agreed', qOpen: 'Open', answer: 'Answer', assumptionL: 'Assumption', nAnswered: (a, n) => `${a}/${n} answered`,
    process: 'Process', processM: 'Functional view of the process the development covers: the stages and what happens in each system.',
    reqs: 'Requirements', outsideSap: 'Outside SAP', see: 'See',
    activity: 'Activity', testsTab: 'Test scenarios', customerTests: 'Tests run by your team', customerTestsM: 'Scenarios your team runs: no hours, only their result.',
    passed: 'Passed', adjust: 'Needs adjustment', pending: 'Pending', customer: 'your team', nonBillable: h => `${h} h of internal work are not billed.`,
    date: 'Date', consultant: 'Consultant', noEntries: 'No hours logged yet.', asOf: d => `As of ${d}`,
    previousIn: h => `Includes ${h} h logged on a previous version of the plan, counted in their phase.`, prevTag: 'previous plan',
    notFound: 'Link not found', notFoundMsg: 'This link does not exist, was revoked or has expired.', contact: 'If you think this is a mistake, contact the team that sent you the link.',
    info: 'Case information', case: 'Case', project: 'Project', customerL: 'Customer', sapArea: 'SAP area', consultants: 'Consultant(s)',
    from: 'Sent by', sentOn: 'Sent on', validUntil: 'Link valid until', detail: 'Detail', message: 'Message from the team',
    confidential: b => `Report prepared by ${b} for the exclusive use of the recipient.`,
  },
  es: {
    title: 'Estatus del caso', page: 'Estatus del caso', summary: 'Resumen', milestones: 'Hitos', hours: 'Horas', entries: 'Registro de horas',
    intro: 'Avance, hitos, preguntas y proceso del caso. Se actualiza en cada visita mientras el enlace esté vigente.',
    overall: 'Avance general', estimated: 'Estimadas', approved: 'Aprobadas', logged: 'Registradas', remaining: 'Restantes', perPhase: 'Avance por fase',
    questions: 'Preguntas', questionsM: 'Preguntas que le hicimos sobre su requerimiento, por categoría, con su respuesta o el supuesto acordado.',
    qAnswered: 'Respondida', qAssumed: 'Supuesto acordado', qOpen: 'Abierta', answer: 'Respuesta', assumptionL: 'Supuesto', nAnswered: (a, n) => `${a}/${n} respondidas`,
    process: 'Proceso', processM: 'Vista funcional del proceso que cubre el desarrollo: las etapas y qué ocurre en cada sistema.',
    reqs: 'Requerimientos', outsideSap: 'Fuera de SAP', see: 'Ver',
    activity: 'Actividad', testsTab: 'Escenarios de prueba', customerTests: 'Pruebas que ejecuta su equipo', customerTestsM: 'Escenarios que ejecuta su equipo: sin horas, solo su resultado.',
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
  const [open, setOpen] = useState(() => new Set());
  const toggle = k => setOpen(p => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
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
  const tests = acts.filter(a => a.customer_run && !a.basis_task);
  const basis = acts.filter(a => a.customer_run && a.basis_task);
  // The hours of the approved proposal (else the plan's estimate) against the billable hours logged.
  const approved = Number(data.approved_hours) > 0 ? r1(data.approved_hours) : null;
  const est = approved ?? r1(plan.reduce((s, a) => s + (Number(a.est_hours) || 0), 0));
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
  // The estimate milestone shows hours only: the approved proposal's (live), never amounts (older snapshots had them).
  const apH = Number(data.approved_hours) > 0 ? Math.round(Number(data.approved_hours) * 10) / 10 : null;
  const milestones = (snap.milestones ?? []).map(m => m.key !== 'estimate' ? m
    : apH ? { ...m, status: 'ok', pill: lang === 'es' ? 'Aprobada' : 'Approved', detail: `${apH.toLocaleString(loc)} h ${lang === 'es' ? 'en la propuesta aprobada' : 'in the approved proposal'}` }
    : { ...m, detail: String(m.detail ?? '').split(' · ').filter(x => !/presupuesto|budget|standard|estándar/i.test(x)).join(' · ') });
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

  // Questions to the customer, one card per category; the functional process, one card per stage.
  const qs = data.questions ?? [];
  const qCats = [...new Set(qs.map(q => q.area || 'functional'))];
  const qOf = a => qs.filter(q => (q.area || 'functional') === a);
  const qTone = q => q.status === 'answered' ? 'ok' : q.status === 'acknowledged' ? 'partial' : 'pending';
  const qLabel = q => q.status === 'answered' ? L.qAnswered : q.status === 'acknowledged' ? L.qAssumed : L.qOpen;
  const catTone = list => list.every(q => q.status === 'answered') ? 'ok' : list.every(q => q.status !== 'open') ? 'partial' : 'pending';
  const proc = data.process?.stages?.length ? data.process : null;
  // Milestone → its tab.
  const goTo = { ...(qs.length ? { questions: 'questions' } : {}), ...(tests.length ? { scenarios: 'tests' } : {}) };
  const slides = [
    { id: 'summary', label: L.summary, Icon: BarChart2, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.intro}</p>
        {data.note && <div className={tile}><p className="text-[11px] uppercase tracking-wide text-slate-400 mb-1">{L.message}</p><p className="text-sm text-slate-200 whitespace-pre-wrap">{data.note}</p></div>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[[L.overall, `${prog.overall ?? 0}%`, '#4F6EF7'], [approved ? L.approved : L.estimated, `${est} h`, '#60a5fa'], [L.logged, `${logged} h`, '#10b981'], [L.remaining, `${r1(Math.max(est - logged, 0))} h`, '#f59e0b']].map(([l, v, c]) => (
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
                    <span className="text-slate-100 font-semibold whitespace-nowrap">{p.pct}% <span className="text-slate-500 font-normal">· {p.customer ? `${p.done}/${p.count} · ${L.customer}` : `${p.done}/${p.count} · ${p.hours} h`}</span></span>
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
                              : `${it.hours ?? 0} h`}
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
        <p className="text-[11px] text-slate-500">{L.confidential(brand)}</p>
      </div>
    ) },
    { id: 'milestones', label: `${L.milestones} · ${milestones.filter(m => m.status === 'ok').length}/${milestones.length}`, Icon: ListChecks, content: (
      <div className="space-y-1.5">
        {snap.at && <p className="text-[11px] text-slate-500">{L.asOf(fmtD(snap.at))}</p>}
        {milestones.map(m => {
          const go = goTo[m.key];
          const body = (<>
            <span className="mt-0.5">{icon(m.status)}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-100">{m.label} {m.pill && <span className="ml-1 text-[11px] font-normal text-slate-400">· {m.pill}</span>}</p>
              {m.detail && <p className="text-xs text-slate-300 mt-0.5">{m.detail}</p>}
            </div>
            {go && <span className="shrink-0 self-center text-xs text-blue-300 flex items-center gap-0.5">{L.see}<ChevronRight size={13} /></span>}
          </>);
          return go
            ? <button key={m.key} type="button" onClick={() => setSlide(go)} className={`${tile} w-full text-left flex items-start gap-3 hover:border-blue-400/50`}>{body}</button>
            : <div key={m.key} className={`${tile} flex items-start gap-3`}>{body}</div>;
        })}
      </div>
    ) },
    ...(qs.length ? [{ id: 'questions', label: `${L.questions} · ${qs.filter(q => q.status === 'answered').length}/${qs.length}`, Icon: HelpCircle, content: (
      <div className="space-y-2">
        <p className="text-sm text-slate-300">{L.questionsM}</p>
        {qCats.map(a => {
          const list = qOf(a);
          return (
            <Fold key={a} tone={catTone(list)} title={qAreaName(a, lang)} sub={L.nAnswered(list.filter(q => q.status === 'answered').length, list.length)}
              right={`${list.length}`} isOpen={open.has(`cat:${a}`)} onToggle={() => toggle(`cat:${a}`)}>
              {list.map(q => (
                <div key={q.id} className="rounded-lg border border-white/10 p-2 space-y-1">
                  <p className="text-xs text-slate-100"><span className="text-slate-400 mr-1">{q.id}</span>{q.text}</p>
                  <p className="text-[11px]"><span className={q.status === 'answered' ? 'text-green-300' : q.status === 'acknowledged' ? 'text-amber-300' : 'text-slate-400'}>{qLabel(q)}</span></p>
                  {q.status === 'answered' && q.answer && <p className="text-xs text-slate-300 whitespace-pre-wrap"><span className="text-slate-400">{L.answer}:</span> {String(q.answer).trim()}</p>}
                  {q.status !== 'answered' && q.assumption && <p className="text-xs text-slate-300 whitespace-pre-wrap"><span className="text-slate-400">{L.assumptionL}:</span> {String(q.assumption).trim()}</p>}
                </div>
              ))}
            </Fold>
          );
        })}
      </div>
    ) }] : []),
    ...(proc ? [{ id: 'process', label: L.process, Icon: Workflow, content: (
      <div className="space-y-2">
        <p className="text-sm text-slate-300">{L.processM}</p>
        {proc.stages.map((st, k) => (
          <Fold key={st.id ?? k} tone="pending" isOpen={open.has(`proc:${k}`)} onToggle={() => toggle(`proc:${k}`)}
            lead={<span className="mt-0.5 shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-slate-500/20 text-slate-300">{k + 1}</span>}
            title={st.title} sub={[st.external ? L.outsideSap : null, (st.requirements ?? []).length ? `${st.requirements.length} ${L.reqs.toLowerCase()}` : null].filter(Boolean).join(' · ') || null}>
            {st.summary && <p className="text-sm text-slate-300">{st.summary}</p>}
            {(proc.lanes ?? []).filter(l => st.steps?.[l.id]).map(l => (
              <div key={l.id} className="rounded-lg border border-white/10 p-2"><p className="text-[10px] uppercase tracking-wide text-slate-400">{l.name}</p><p className="text-xs text-slate-200">{st.steps[l.id]}</p></div>
            ))}
            {(st.requirements ?? []).length > 0 && <p><span className="text-slate-400">{L.reqs}:</span> {st.requirements.join(', ')}</p>}
          </Fold>
        ))}
      </div>
    ) }] : []),
    ...(tests.length ? [{ id: 'tests', label: `${L.testsTab} · ${tests.filter(a => a.test_outcome === 'passed').length}/${tests.length}`, Icon: ListChecks, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.customerTestsM}</p>
        <div className="space-y-1.5">
          {tests.map(a => (
            <div key={a.id} className={`${tile} flex items-start gap-3`}>
              <span className="mt-0.5">{icon(a.test_outcome === 'passed' ? 'ok' : a.test_outcome === 'needs_adjustment' ? 'warning' : null)}</span>
              <span className="flex-1 min-w-0 text-xs text-slate-200">{a.title}</span>
              <span className="text-xs whitespace-nowrap">{outcome(a)}</span>
            </div>
          ))}
        </div>
      </div>
    ) }] : []),
    ...(basis.length ? [{ id: 'basis', label: `Basis · ${basis.filter(a => a.test_outcome === 'passed').length}/${basis.length}`, Icon: ListChecks, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{lang === 'es' ? 'Actividades Basis que realiza su equipo: sin horas; nosotros las verificamos.' : 'Basis activities your team does: no hours; we verify them.'}</p>
        <div className="space-y-1.5">
          {basis.map(a => (
            <div key={a.id} className={`${tile} flex items-start gap-3`}>
              <span className="mt-0.5">{icon(a.test_outcome === 'passed' ? 'ok' : a.test_outcome === 'needs_adjustment' ? 'warning' : null)}</span>
              <span className="flex-1 min-w-0 text-xs text-slate-200">{a.no ? `#${a.no} · ` : ''}{a.title}</span>
              <span className="text-xs whitespace-nowrap">{a.test_outcome === 'passed' ? (lang === 'es' ? 'Verificada' : 'Verified') : a.test_outcome === 'needs_adjustment' ? (lang === 'es' ? 'Requiere corrección' : 'Needs correction') : (lang === 'es' ? 'Pendiente' : 'Pending')}</span>
            </div>
          ))}
        </div>
      </div>
    ) }] : []),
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
