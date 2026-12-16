// /case-hours/:token — status of a case for the customer (no login): the progress per phase against the hours of the
// approved proposal (only billable hours, no amounts), the milestones of the case (clicking one opens its tab), the
// questions to the customer by category, the functional view of the process, the activity detail inside each phase and
// the test scenarios / Basis activities the customer's team does. Hours, questions and process are live; the milestones
// are as they were when the link was sent or refreshed. Same look as the other customer reports.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, BarChart2, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, HelpCircle, Hourglass, ListChecks, Loader2, ShieldCheck, Workflow, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { phaseProgress } from "../lib/caseStatus.js";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";
import { Fold } from "../components/ReportFold.jsx";
import CustomerQuestionsView from "./CustomerQuestionsView.jsx";
import { qAreaName } from "../lib/questions.js";
import { WAITING_KINDS, waitingText } from "../lib/projectStatus.js";

const T = {
  en: {
    title: 'Case status', page: 'Case status', summary: 'Summary', milestones: 'Milestones', hours: 'Hours', entries: 'Time entries',
    intro: 'Progress, milestones, questions and process of the case. It is updated on each visit while the link is valid.',
    overall: 'Overall progress', estimated: 'Estimated', approved: 'Approved', logged: 'Logged', remaining: 'To do (estimate)', toBill: 'Still to bill (estimate)', projection: (p, a) => `Projected at close: ${p} h of the ${a} h approved.`, perPhase: 'Progress per phase',
    questions: 'Questions', questionsM: 'Questions we asked about your requirement, by category, with your answer or, while it is open, the assumption we propose for you to confirm.',
    qAnswered: 'Answered', qReview: 'Answered · in review', yourAnswer: 'Your answer', answerBtn: n => `Answer the ${n} open question${n === 1 ? '' : 's'}`, answerM: 'You can answer here, or confirm the proposed assumption. Save as you go and send when you are done.', qAssumed: 'Open · assumption to confirm', qOpen: 'Open', answer: 'Answer', assumptionL: 'Proposed assumption', nAnswered: (a, n) => `${a}/${n} answered`,
    process: 'Process', processM: 'Functional view of the process the development covers: the stages and what happens in each system.',
    reqs: 'Requirements', outsideSap: 'Outside SAP', see: 'See', laneStage: 'Lane / stage', processPick: 'Tap a stage to see its detail and requirements.',
    pendingTab: 'Pending on your side', pendingIntro: 'To move forward we are waiting for the following. Open each item to complete it.',
    noPending: 'Nothing is pending on your side right now. Thank you.', openQs: n => `${n} open question${n === 1 ? '' : 's'} to answer or confirm`, openQsM: 'Answer them or confirm the proposed assumption.', ccImpl: d => `Level of what is implemented, verified in the system on ${d}.`, since: 'since', until: 'valid until', open: 'Open',
    cc: 'Clean Core', ccIntro: 'How the solution keeps SAP standard (Clean Core): level A is the cleanest, C uses internal SAP components and carries more risk in upgrades.',
    level: 'Level', requestedL: 'Requested', complies: 'meets the requested level', notComplies: 'does not meet the requested level',
    ccParts: 'Parts of the solution', ccAlts: 'Alternatives to improve the level', ccReport: 'See the Clean Core report', ccAccepted: (n, d) => `Accepted${n ? ` by ${n}` : ''}${d ? ` on ${d}` : ''}`,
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
    overall: 'Avance general', estimated: 'Estimadas', approved: 'Aprobadas', logged: 'Registradas', remaining: 'Por ejecutar (estimado)', toBill: 'Por facturar (estimado)', projection: (p, a) => `Proyección al cierre: ${p} h de las ${a} h aprobadas.`, perPhase: 'Avance por fase',
    questions: 'Preguntas', questionsM: 'Preguntas que le hicimos sobre su requerimiento, por categoría, con su respuesta o, mientras esté abierta, el supuesto que proponemos para que lo confirme.',
    qAnswered: 'Respondida', qReview: 'Respondida · en revisión', yourAnswer: 'Su respuesta', answerBtn: n => `Responder ${n === 1 ? 'la pregunta abierta' : `las ${n} preguntas abiertas`}`, answerM: 'Puede responder aquí o confirmar el supuesto propuesto. Guarde mientras avanza y envíe al terminar.', qAssumed: 'Abierta · supuesto por confirmar', qOpen: 'Abierta', answer: 'Respuesta', assumptionL: 'Supuesto propuesto', nAnswered: (a, n) => `${a}/${n} respondidas`,
    process: 'Proceso', processM: 'Vista funcional del proceso que cubre el desarrollo: las etapas y qué ocurre en cada sistema.',
    reqs: 'Requerimientos', outsideSap: 'Fuera de SAP', see: 'Ver', laneStage: 'Carril / etapa', processPick: 'Toque una etapa para ver su detalle y sus requerimientos.',
    pendingTab: 'Pendientes de su parte', pendingIntro: 'Para avanzar esperamos lo siguiente. Abra cada punto para completarlo.',
    noPending: 'No hay nada pendiente de su parte en este momento. Gracias.', openQs: n => `${n} pregunta${n === 1 ? '' : 's'} abierta${n === 1 ? '' : 's'} por responder o confirmar`, openQsM: 'Respóndalas o confirme el supuesto propuesto.', ccImpl: d => `Nivel de lo implementado, verificado en el sistema el ${d}.`, since: 'desde', until: 'vigente hasta', open: 'Abrir',
    cc: 'Clean Core', ccIntro: 'Cómo la solución se mantiene en el estándar de SAP (Clean Core): el nivel A es el más limpio y el C usa componentes internos de SAP, con más riesgo en las actualizaciones.',
    level: 'Nivel', requestedL: 'Solicitado', complies: 'cumple el nivel solicitado', notComplies: 'no cumple el nivel solicitado',
    ccParts: 'Partes de la solución', ccAlts: 'Alternativas para mejorar el nivel', ccReport: 'Ver el informe Clean Core', ccAccepted: (n, d) => `Aceptado${n ? ` por ${n}` : ''}${d ? ` el ${d}` : ''}`,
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
// Lane colours of the process matrix (same palette as the case's Process tab).
const LANE_TINT = ['rgba(14,165,233,0.14)', 'rgba(59,130,246,0.14)', 'rgba(139,92,246,0.14)', 'rgba(245,158,11,0.14)', 'rgba(16,185,129,0.14)'];
const LANE_LINE = ['rgba(14,165,233,0.40)', 'rgba(59,130,246,0.40)', 'rgba(139,92,246,0.40)', 'rgba(245,158,11,0.40)', 'rgba(16,185,129,0.40)'];
const r1 = n => Math.round((Number(n) || 0) * 10) / 10;

export default function CaseHoursReportView({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [slide, setSlide] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [openPhases, setOpenPhases] = useState({});
  const [open, setOpen] = useState(() => new Set());
  const [procSel, setProcSel] = useState(null);
  const [answering, setAnswering] = useState(null);   // token of the questions link whose form is open over the report
  const [reload, setReload] = useState(0);
  const [billing, setBilling] = useState(null);   // stage selected in the process matrix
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
    // By object of the approved proposal (when the case has its billing plan): still to bill and projection at close.
    supabase.rpc('case_billing_by_token', { p_token: token }).then(({ data: b }) => setBilling(b ?? null));
  }, [token, reload]);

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
    const all = acts.map(a => ({ ...a, task_no: a.no, progress_pct: a.progress, est_hours: a.est_hours, hours_pct: a.pct ?? null }));
    const entries = all.filter(a => Number(a.logged) > 0).map(a => ({ activity_id: a.id, hours: Number(a.logged) }));
    try { return phaseProgress({ activities: all.filter(a => !a.previous), allActivities: all, timeEntries: entries, phases: defs }); }
    catch { return snap.progress ?? {}; }
  })();
  // Work still to do, on the same basis as the progress (estimate × what is left of each current activity), so the
  // tiles agree with the %: the approved hours not used are not work left. Projection = logged + to do, never above
  // what was approved (the customer is billed at most that).
  const toDo = r1((prog.phases ?? []).flatMap(p => p.items ?? []).filter(it => !it.previous && !it.customer)
    .reduce((sum, it) => sum + (Number(it.estHours) || 0) * (1 - (Number(it.pct) || 0) / 100), 0));
  // With the billing plan of the case, by object of the approved proposal: what is still to bill and the projection
  // (a delivered object is billed up to its approved hours; one moved to the customer's team is not billed).
  const byObject = approved && billing && Number(billing.projected) > 0;
  const projected = byObject ? r1(billing.projected) : r1(Math.min(logged + toDo, est));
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
  // Answered through a questions link and not applied by the team yet: in review (no longer pending on the customer).
  const inReview = q => q.status !== 'answered' && !!String(q.customer_answer ?? '').trim();
  const qLabel = q => q.status === 'answered' ? L.qAnswered : inReview(q) ? L.qReview : q.status === 'acknowledged' ? L.qAssumed : L.qOpen;
  // A question with an assumption the customer never confirmed is still open: it counts as pending on their side.
  const catTone = list => list.every(q => q.status === 'answered') ? 'ok' : list.every(q => q.status === 'answered' || inReview(q)) ? 'partial' : 'pending';
  const openQs = qs.filter(q => q.status !== 'answered' && !inReview(q));
  const ansLink = openQs.length && data.answer_link?.token ? data.answer_link : null;
  const proc = data.process?.stages?.length ? data.process : null;
  // What we wait for from the customer (with its links) and the Clean Core result.
  const waiting = data.waiting ?? [];
  const cc = data.clean_core?.level ? data.clean_core : null;
  const ccOk = cc ? (cc.complies === true || cc.complies === 'yes' ? true : cc.complies === false || cc.complies === 'no' ? false : null) : null;
  const lvlTone = l => (String(l).toUpperCase() === 'A' ? 'text-green-300 border-green-500/40 bg-green-500/10' : String(l).toUpperCase() === 'B' ? 'text-blue-300 border-blue-500/40 bg-blue-500/10' : 'text-amber-300 border-amber-500/40 bg-amber-500/10');
  const waitLink = w => (
    <a key={`${w.kind}:${w.token}`} href={`/${WAITING_KINDS[w.kind]?.path}/${w.token}`} target="_blank" rel="noreferrer"
      className="flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 hover:bg-amber-500/15 transition">
      <Hourglass size={16} className="text-amber-300 flex-shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-slate-100">{waitingText(w, lang === 'es')}</span>
        <span className="block text-[11px] text-slate-400">{L.since} {fmtD(w.since)}{w.expires_at ? ` · ${L.until} ${fmtD(w.expires_at)}` : ''}</span>
      </span>
      <span className="text-xs font-semibold text-blue-300 inline-flex items-center gap-1 flex-shrink-0">{L.open}<ExternalLink size={12} /></span>
    </a>
  );
  // Milestone → its tab (a milestone waiting for the customer opens the pending items, where its link is).
  const waitKinds = new Set(waiting.map(w => w.kind));
  // Open questions not in a questions link waiting for the customer: a pending item that opens the questions tab.
  const qPending = openQs.length > 0 && !waitKinds.has('questions');
  const nPending = waiting.length + (qPending ? 1 : 0);
  const goTo = {
    ...(qs.length ? { questions: waitKinds.has('questions') ? 'pending' : 'questions' } : {}),
    ...(tests.length ? { scenarios: 'tests' } : {}),
    ...(cc ? { clean_core: 'cleancore' } : waitKinds.has('clean_core') ? { clean_core: 'pending' } : {}),
    ...(waitKinds.has('proposal') ? { proposal: 'pending' } : {}),
    ...(waitKinds.has('spec_review') ? { spec: 'pending' } : {}),
    ...(waitKinds.has('tech_report') ? { tech_report: 'pending' } : {}),
  };
  const slides = [
    { id: 'summary', label: L.summary, Icon: BarChart2, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.intro}</p>
        {data.note && <div className={tile}><p className="text-[11px] uppercase tracking-wide text-slate-400 mb-1">{L.message}</p><p className="text-sm text-slate-200 whitespace-pre-wrap">{data.note}</p></div>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[[L.overall, `${prog.overall ?? 0}%`, '#4F6EF7'], [approved ? L.approved : L.estimated, `${est} h`, '#60a5fa'], [L.logged, `${logged} h`, '#10b981'], byObject ? [L.toBill, `${r1(billing.to_bill)} h`, '#f59e0b'] : [L.remaining, `${toDo} h`, '#f59e0b']].map(([l, v, c]) => (
            <div key={l} className="rounded-xl border border-white/10 p-3" style={{ borderTop: `3px solid ${c}` }}><p className="text-2xl font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
          ))}
        </div>
        {approved && <p className="text-xs text-slate-400">{L.projection(projected, est)}</p>}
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
        {nPending > 0 && (
          <button type="button" onClick={() => setSlide('pending')} className="w-full text-left rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300 font-semibold inline-flex items-center gap-2">
            <Hourglass size={15} />{nPending} {L.pendingTab.toLowerCase()}<ChevronRight size={14} className="ml-auto" />
          </button>
        )}
        <p className="text-[11px] text-slate-500">{L.confidential(brand)}</p>
      </div>
    ) },
    { id: 'pending', label: `${L.pendingTab} · ${nPending}`, Icon: Hourglass, content: (
      <div className="space-y-2">
        {nPending ? <p className="text-sm text-slate-300">{L.pendingIntro}</p>
          : <div className="rounded-xl border border-green-500/40 bg-green-500/10 p-3 flex items-start gap-2"><CheckCircle2 size={18} className="text-green-400 flex-shrink-0" /><p className="text-sm text-green-300">{L.noPending}</p></div>}
        {waiting.map(waitLink)}
        {qPending && (
          <button type="button" onClick={() => (ansLink ? setAnswering(ansLink.token) : setSlide('questions'))}
            className="w-full text-left flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 hover:bg-amber-500/15 transition">
            <HelpCircle size={16} className="text-amber-300 flex-shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-slate-100">{L.openQs(openQs.length)}</span>
              <span className="block text-[11px] text-slate-400">{L.openQsM}</span>
            </span>
            <ChevronRight size={14} className="text-blue-300 flex-shrink-0" />
          </button>
        )}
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
    ...(cc ? [{ id: 'cleancore', label: `${L.cc} · ${L.level} ${cc.level}`, Icon: ShieldCheck, content: (
      <div className="space-y-2">
        <p className="text-sm text-slate-300">{L.ccIntro}</p>
        <div className={tile}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-sm font-bold rounded-full border px-3 py-1 ${lvlTone(cc.level)}`}>{L.level} {cc.level}</span>
            {cc.requested_level && <span className="text-xs text-slate-400">{L.requestedL}: {L.level.toLowerCase()} {cc.requested_level}</span>}
            {ccOk !== null && <span className={`text-xs font-semibold ${ccOk ? 'text-green-300' : 'text-amber-300'}`}>{ccOk ? L.complies : L.notComplies}</span>}
          </div>
          {cc.implemented && cc.at && <p className="text-[11px] text-slate-400 mt-2">{L.ccImpl(fmtD(cc.at))}</p>}
          {cc.summary && <p className="text-sm text-slate-200 mt-2 leading-relaxed">{cc.summary}</p>}
          {cc.requested && <p className="text-xs text-slate-400 mt-2">{cc.requested}</p>}
          {cc.link?.status === 'accepted' && <p className="text-xs text-green-300 mt-2">{L.ccAccepted(cc.link.customer_name, fmtD(cc.link.decided_at))}</p>}
          {cc.link?.token && (
            <a href={`/clean-core/${cc.link.token}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-300 hover:underline">{L.ccReport}<ExternalLink size={12} /></a>
          )}
        </div>
        {(cc.components ?? []).length > 0 && (
          <Fold tone="pending" title={L.ccParts} right={`${cc.components.length}`} isOpen={open.has('cc:parts')} onToggle={() => toggle('cc:parts')}>
            {cc.components.map((x, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className={`shrink-0 text-[10px] font-bold rounded-full border px-1.5 py-0.5 ${lvlTone(x.level)}`}>{x.level}</span>
                <span className="min-w-0"><span className="text-slate-100">{x.label}</span>{x.reason && <span className="block text-slate-400">{x.reason}</span>}</span>
              </div>
            ))}
          </Fold>
        )}
        {(cc.alternatives ?? []).length > 0 && (
          <Fold tone="pending" title={L.ccAlts} right={`${cc.alternatives.length}`} isOpen={open.has('cc:alts')} onToggle={() => toggle('cc:alts')}>
            {cc.alternatives.map((x, i) => (
              <div key={x.id ?? i} className="flex items-start gap-2">
                {x.level && <span className={`shrink-0 text-[10px] font-bold rounded-full border px-1.5 py-0.5 ${lvlTone(x.level)}`}>{x.level}</span>}
                <span className="min-w-0"><span className="text-slate-100">{x.title}</span>{x.benefit && <span className="block text-slate-400">{x.benefit}</span>}</span>
              </div>
            ))}
          </Fold>
        )}
      </div>
    ) }] : []),
    ...(qs.length ? [{ id: 'questions', label: `${L.questions} · ${qs.filter(q => q.status === 'answered').length}/${qs.length}`, Icon: HelpCircle, content: (
      <div className="space-y-2">
        <p className="text-sm text-slate-300">{L.questionsM}</p>
        {ansLink && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
            <p className="text-xs text-slate-300">{L.answerM}</p>
            <button type="button" onClick={() => setAnswering(ansLink.token)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-3 py-1.5"><HelpCircle size={14} />{L.answerBtn(openQs.length)}</button>
          </div>
        )}
        {qCats.map(a => {
          const list = qOf(a);
          return (
            <Fold key={a} tone={catTone(list)} title={qAreaName(a, lang)} sub={L.nAnswered(list.filter(q => q.status === 'answered').length, list.length)}
              right={`${list.length}`} isOpen={open.has(`cat:${a}`)} onToggle={() => toggle(`cat:${a}`)}>
              {list.map(q => (
                <div key={q.id} className="rounded-lg border border-white/10 p-2 space-y-1">
                  <p className="text-xs text-slate-100"><span className="text-slate-400 mr-1">{q.id}</span>{q.text}</p>
                  <p className="text-[11px]"><span className={q.status === 'answered' ? 'text-green-300' : inReview(q) ? 'text-blue-300' : q.status === 'acknowledged' ? 'text-amber-300' : 'text-slate-400'}>{qLabel(q)}</span></p>
                  {q.status === 'answered' && q.answer && <p className="text-xs text-slate-300 whitespace-pre-wrap"><span className="text-slate-400">{L.answer}:</span> {String(q.answer).trim()}</p>}
                  {inReview(q) && <p className="text-xs text-slate-300 whitespace-pre-wrap"><span className="text-slate-400">{L.yourAnswer}:</span> {String(q.customer_answer).trim()}</p>}
                  {q.status !== 'answered' && !inReview(q) && q.assumption && <p className="text-xs text-slate-300 whitespace-pre-wrap"><span className="text-slate-400">{L.assumptionL}:</span> {String(q.assumption).trim()}</p>}
                </div>
              ))}
            </Fold>
          );
        })}
      </div>
    ) }] : []),
    ...(proc ? [{ id: 'process', label: L.process, Icon: Workflow, content: (
      // Same view as the Process tab of the case: lanes × stages (scrolls sideways, the lane column stays), and the
      // detail of the stage chosen below it (functional only: no objects, activities or progress).
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.processM}</p>
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="border-separate border-spacing-0 min-w-full">
            <thead>
              <tr>
                <th className="sticky left-0 z-20 w-28 min-w-[7rem] p-2 text-left text-[11px] font-semibold text-slate-400 border-b border-white/10" style={{ background: 'var(--t-card-bg)' }}>{L.laneStage}</th>
                {proc.stages.map((st, i) => (
                  <th key={(st.id ?? '') + i} onClick={() => setProcSel(procSel === i ? null : i)}
                    className={`min-w-[12rem] max-w-[15rem] p-2 text-left align-top cursor-pointer border-b border-l border-white/10 ${procSel === i ? 'bg-blue-500/15' : 'hover:bg-white/5'}`}>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400"><span className="font-mono">{i + 1}</span>
                      {st.external && <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/15 text-amber-300">{L.outsideSap.toLowerCase()}</span>}</div>
                    <div className="text-xs font-semibold text-slate-100 leading-snug mt-0.5">{st.title}</div>
                    <div className="mt-1 text-[10px] text-slate-400">{(st.requirements ?? []).length} REQ</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(proc.lanes ?? []).map((l, li) => (
                <tr key={l.id}>
                  <td className="sticky left-0 z-20 p-2 w-28 min-w-[7rem] text-xs font-semibold text-slate-100 border-b border-r border-white/10"
                    style={{ backgroundColor: 'var(--t-card-bg)', backgroundImage: `linear-gradient(${LANE_TINT[li % LANE_TINT.length]}, ${LANE_TINT[li % LANE_TINT.length]})` }}>{l.name}</td>
                  {proc.stages.map((st, i) => {
                    const txt = st.steps?.[l.id];
                    return (
                      <td key={(st.id ?? '') + i} onClick={() => setProcSel(i)} className={`p-2 align-top border-b border-l border-white/5 cursor-pointer ${procSel === i ? 'bg-blue-500/5' : ''}`}>
                        {txt ? <div className="rounded-lg border p-2 text-[11px] leading-snug text-slate-200" style={{ background: LANE_TINT[li % LANE_TINT.length], borderColor: LANE_LINE[li % LANE_LINE.length] }}>{txt}</div> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {procSel == null && <p className="text-[11px] text-slate-500">{L.processPick}</p>}
        {procSel != null && proc.stages[procSel] && (() => {
          const st = proc.stages[procSel];
          const reqs = st.requirements ?? [];
          return (
            <div className="rounded-2xl border border-blue-500/40 p-3 space-y-2">
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-100">{procSel + 1}. {st.title}</p>
                  {st.summary && <p className="text-xs text-slate-300 mt-1 whitespace-pre-line">{st.summary}</p>}
                </div>
                <button type="button" onClick={() => setProcSel(null)} className="text-slate-400 hover:text-slate-200"><XCircle size={16} /></button>
              </div>
              {reqs.length > 0 && (
                <Fold tone="pending" title={L.reqs} right={`${reqs.length}`} isOpen={open.has(`procreq:${procSel}`)} onToggle={() => toggle(`procreq:${procSel}`)}>
                  {reqs.map(id => (
                    <p key={id} className="text-xs text-slate-200"><span className="font-mono font-semibold text-slate-400 mr-1">{id}</span>{proc.req_texts?.[id] ?? ''}</p>
                  ))}
                </Fold>
              )}
            </div>
          );
        })()}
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
  // With nothing pending, that tab goes last (it stays, with its "nothing pending" note).
  if (!nPending) { const i = slides.findIndex(x => x.id === 'pending'); if (i >= 0) slides.push(...slides.splice(i, 1)); }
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
      {/* Questions form (the same page as the questions link) over the report; on sending, the report reloads. */}
      {answering && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => { setAnswering(null); setReload(r => r + 1); }}>
          <div className="w-full max-w-5xl" onClick={e => e.stopPropagation()}>
            <CustomerQuestionsView token={answering} embedded onBack={() => { setAnswering(null); setReload(r => r + 1); }} />
          </div>
        </div>
      )}
    </div>
  );
}
