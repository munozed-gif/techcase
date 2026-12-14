// /questions/:token — the customer answers the open questions of a case without logging in
// (spec_questions_by_token / spec_questions_answer). Same look as the technical tests report: side bar with the
// case information, fixed header, one card per category of questions and a fixed footer with who answers.
// Answers can be saved as a draft and sent once. The page is in the language of the user who sent the link.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, Flag, Briefcase, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Code2, Database, HelpCircle, KeyRound, Loader2, Save, Send, Server, Share2, Target, Lightbulb } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";
import { qAreaName } from "../lib/questions.js";
import { Fold, TONE } from "../components/ReportFold.jsx";

const T = {
  en: {
    title: 'Questions about your requirement', page: 'Questions for the customer', intro: 'Before we write the functional specification we need your answers to these points. Answer what you can — you can save and come back later with the same link.',
    contradiction: 'Contradiction', ambiguity: 'To clarify', missing: 'Missing information',
    sources: 'Where we found it', assumption: 'If there is no answer we will assume', answerPh: 'Your answer…', useAssumption: 'Agree with the assumption',
    assumptionOk: a => `Agreed: ${a}`,
    name: 'Your name', email: 'Your e-mail (optional)', save: 'Save draft', saved: 'Draft saved', send: 'Send answers', sending: 'Sending…',
    nameReq: 'Please enter your name to send the answers.', confirmSend: n => `Send the answers? ${n} question(s) without an answer will use the stated assumption.`,
    confirmTitle: 'Send your answers?', confirmCount: (a, t) => `You answered ${a} of ${t} question(s).`,
    confirmMissing: n => `${n} question(s) without an answer will use the assumption shown next to each one.`,
    confirmBy: n => `Sent by: ${n}`, confirmFinal: 'Once sent, the answers can no longer be changed from this link. If you are not done, save a draft and come back later.',
    certify: 'I confirm that I finished answering and that these are the answers I want to send.', keepEditing: 'Keep answering', confirmSendBtn: 'Yes, send the answers',
    doneTitle: 'Answers received', doneMsg: 'Thank you. The team will use your answers in the specification.',
    notFound: 'Link not found', notFoundMsg: 'This link does not exist, was revoked or has expired.', contact: 'If you think this is a mistake, contact the team that sent you the link.',
    caseInfo: 'Case information', case: 'Case', project: 'Project', area: 'Area', sapArea: 'SAP area', priority: 'Priority', consultants: 'Consultant(s)',
    from: 'Sent by', sentOn: 'Sent on', validUntil: 'Link valid until', progress: 'Answered', answered: (a, n) => `${a} of ${n} answered`,
    start: 'Start', byCat: 'By category', nCats: 'Categories', open: 'Open', detail: 'Detail', back: 'Back', hint: 'Go through each category with the arrows or the tabs above.',
    priorities: { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical', urgent: 'Urgent' },
    expandAll: 'Expand all', collapseAll: 'Collapse all', toAnswer: 'To answer', answeredOne: 'Answered', stage: 'Stage', otherQ: 'Not linked to a stage',
    byStage: 'By process stage', procIntro: 'Stages of the process that the questions affect.', nQ: n => `${n} question(s)`,
    stAll: 'All questions answered: send them with the button below.', stSome: (a, t) => `${a} of ${t} answered — you can save and come back later.`, stNone: 'No question answered yet.',
  },
  es: {
    title: 'Preguntas sobre su requerimiento', page: 'Preguntas para el cliente', intro: 'Antes de escribir la especificación funcional necesitamos sus respuestas a estos puntos. Responda lo que pueda — puede guardar y volver más tarde con el mismo enlace.',
    contradiction: 'Contradicción', ambiguity: 'Por aclarar', missing: 'Información faltante',
    sources: 'Dónde lo encontramos', assumption: 'Si no hay respuesta asumiremos', answerPh: 'Su respuesta…', useAssumption: 'De acuerdo con el supuesto',
    assumptionOk: a => `De acuerdo: ${a}`,
    name: 'Su nombre', email: 'Su correo (opcional)', save: 'Guardar borrador', saved: 'Borrador guardado', send: 'Enviar respuestas', sending: 'Enviando…',
    nameReq: 'Ingrese su nombre para enviar las respuestas.', confirmSend: n => `¿Enviar las respuestas? ${n} pregunta(s) sin respuesta usarán el supuesto indicado.`,
    confirmTitle: '¿Enviar sus respuestas?', confirmCount: (a, t) => `Respondió ${a} de ${t} pregunta(s).`,
    confirmMissing: n => `${n} pregunta(s) sin respuesta usarán el supuesto indicado en cada una.`,
    confirmBy: n => `Enviado por: ${n}`, confirmFinal: 'Una vez enviadas, las respuestas ya no se pueden cambiar desde este enlace. Si no ha terminado, guarde un borrador y vuelva más tarde.',
    certify: 'Confirmo que terminé de responder y que estas son las respuestas que deseo enviar.', keepEditing: 'Seguir respondiendo', confirmSendBtn: 'Sí, enviar las respuestas',
    doneTitle: 'Respuestas recibidas', doneMsg: 'Gracias. El equipo usará sus respuestas en la especificación.',
    notFound: 'Enlace no encontrado', notFoundMsg: 'Este enlace no existe, fue revocado o venció.', contact: 'Si cree que es un error, contacte al equipo que le envió el enlace.',
    caseInfo: 'Información del caso', case: 'Caso', project: 'Proyecto', area: 'Área', sapArea: 'Área SAP', priority: 'Prioridad', consultants: 'Consultor(es)',
    from: 'Enviado por', sentOn: 'Fecha de envío', validUntil: 'Enlace válido hasta', progress: 'Respondidas', answered: (a, n) => `${a} de ${n} respondidas`,
    start: 'Inicio', byCat: 'Por categoría', nCats: 'Categorías', open: 'Abrir', detail: 'Detalle', back: 'Volver', hint: 'Recorra cada categoría con las flechas o las pestañas de arriba.',
    priorities: { low: 'Baja', medium: 'Media', high: 'Alta', critical: 'Crítica', urgent: 'Urgente' },
    expandAll: 'Expandir todo', collapseAll: 'Contraer todo', toAnswer: 'Por responder', answeredOne: 'Respondida', stage: 'Etapa', otherQ: 'Sin etapa del proceso',
    byStage: 'Por etapa del proceso', procIntro: 'Etapas del proceso a las que afectan las preguntas.', nQ: n => `${n} pregunta(s)`,
    stAll: 'Todas las preguntas respondidas: envíelas con el botón de abajo.', stSome: (a, t) => `${a} de ${t} respondidas — puede guardar y volver más tarde.`, stNone: 'Aún no hay preguntas respondidas.',
  },
};
// Tone of a set of questions from how many are answered.
const ansTone = (d, n) => (n && d === n ? 'ok' : d ? 'partial' : 'pending');
const preview = t => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > 150 ? `${x.slice(0, 150)}…` : x; };
const KIND_CLS = { contradiction: 'bg-red-500/15 text-red-300 border-red-500/40', ambiguity: 'bg-amber-500/15 text-amber-300 border-amber-500/40', missing: 'bg-blue-500/15 text-blue-300 border-blue-500/40' };
const AREA_ICON = { functional: Target, abap: Code2, basis: Server, security: KeyRound, integration: Share2, data: Database, testing: CheckCircle2, management: Briefcase };
const field = "w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-[#4F6EF7]";

// embedded: shown inside the app (My reviews) for a signed-in customer user — no side bar, a back button,
// the app's theme and the user's name pre-filled.
export default function CustomerQuestionsView({ token, embedded = false, defaultName = '', onBack, onSent }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [answers, setAnswers] = useState({});
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [confirming, setConfirming] = useState(false);   // the confirmation before sending
  const [certified, setCertified] = useState(false);
  const [busy, setBusy] = useState(null);       // 'save' | 'send'
  const [msg, setMsg] = useState(null);
  const [done, setDone] = useState(false);
  const [slide, setSlide] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [openSet, setOpenSet] = useState(() => new Set());   // folded cards that are open
  const isOpen = k => openSet.has(k);
  const toggle = k => setOpenSet(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const dark = usePublicTheme(!embedded);
  const mainRef = useRef(null);
  const [mainH, setMainH] = useState(600);
  useEffect(() => {
    const el = mainRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setMainH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!data, done]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    supabase.rpc('spec_questions_by_token', { p_token: token }).then(({ data: d, error: e }) => {
      if (e || !d || d.expired) { setError(true); return; }
      setData(d);
      setAnswers(Object.fromEntries(Object.entries(d.answers ?? {}).map(([k, v]) => [k, v?.answer ?? ''])));
      setName(d.customer_name || defaultName || '');
      if (d.status === 'answered') setDone(true);
    });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // The language of the user who sent (or last copied) the link; else the browser's.
  const lang = (() => {
    const l = data?.platform?.lang;
    if (l && T[l]) return l;
    const nav = (typeof navigator !== 'undefined' ? navigator.language : 'es').split('-')[0];
    return T[nav] ? nav : 'es';
  })();
  const L = T[lang];
  const loc = lang === 'es' ? 'es' : 'en';
  const qs = data?.questions ?? [];
  const nAnswered = qs.filter(q => answers[q.id]?.trim()).length;
  const payload = () => Object.fromEntries(qs.map(q => [q.id, { answer: answers[q.id] ?? '' }]));
  const shell = { ...(dark ? BG : BG_LIGHT), ...(embedded ? { minHeight: 0, height: '78vh', borderRadius: 16, overflow: 'hidden' } : { height: '100dvh', overflow: 'hidden' }), display: 'flex' };

  async function save(final, confirmed = false) {
    setMsg(null);
    if (final) {
      if (!name.trim()) { setMsg({ err: true, text: L.nameReq }); return; }
      // Always confirm: sending is final (the answers can no longer be changed).
      if (!confirmed) { setCertified(false); setConfirming(true); return; }
      setConfirming(false);
    }
    setBusy(final ? 'send' : 'save');
    const { error: e } = await supabase.rpc('spec_questions_answer', { p_token: token, p_answers: payload(), p_name: name || null, p_email: email || null, p_final: final });
    setBusy(null);
    if (e) { setMsg({ err: true, text: e.message }); return; }
    if (final) { setDone(true); onSent?.(); } else { setMsg({ err: false, text: L.saved }); setTimeout(() => setMsg(null), 2500); }
  }

  const backBtn = embedded && onBack ? (
    <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-slate-300 hover:text-slate-100"><ChevronLeft size={16} />{L.back}</button>
  ) : null;

  if (error) return (
    <div className={dark ? 'arena-dark' : 'tr-light'} style={{ ...shell, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      {!dark && <style>{LIGHT_CSS}</style>}
      {backBtn}
      <div className="text-center max-w-sm mt-3">
        <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center mx-auto mb-4"><AlertCircle size={24} className="text-red-400" /></div>
        <h2 className="text-lg font-bold mb-2">{L.notFound}</h2>
        <p className="text-slate-400 text-sm">{L.notFoundMsg}</p>
        <p className="text-slate-500 text-xs mt-3">{L.contact}</p>
      </div>
    </div>
  );
  if (!data) return <div style={{ ...shell, alignItems: 'center', justifyContent: 'center' }}><Loader2 className="animate-spin text-slate-400" /></div>;

  // Categories in the order the questions come, each with its own card.
  const areaLabel = a => data.platform?.area_labels?.[a]?.[lang === 'es' ? 1 : 0]
    || (data.platform?.area === a && data.platform?.area_label?.[lang === 'es' ? 1 : 0]) || qAreaName(a, lang);
  const cats = [...new Set(qs.map(q => q.area || 'functional'))];
  const ofCat = a => qs.filter(q => (q.area || 'functional') === a);
  const doneOf = a => ofCat(a).filter(q => answers[q.id]?.trim()).length;
  const daysLeft = data.expires_at ? Math.ceil((new Date(data.expires_at) - Date.now()) / 86400000) : null;
  const brand = data.platform?.name || 'Arena Solutions Platform';
  const infoRows = [
    [L.case, `${data.case_ref ? data.case_ref + ' — ' : ''}${data.case_title ?? ''}`], [L.project, data.project],
    [L.area, data.platform?.area ? areaLabel(data.platform.area) : null], [L.sapArea, data.area_sap],
    [L.priority, L.priorities[data.priority] ?? data.priority], [L.consultants, (data.consultants ?? []).join(', ') || null],
    [L.from, data.creator_name], [L.sentOn, (data.sent_at || data.created_at) ? new Date(data.sent_at || data.created_at).toLocaleDateString(loc) : null],
    [L.validUntil, data.expires_at ? `${new Date(data.expires_at).toLocaleDateString(loc)}${daysLeft !== null ? ` (${Math.max(daysLeft, 0)} d)` : ''}` : null],
    [L.progress, L.answered(nAnswered, qs.length)],
  ].filter(([, v]) => v);

  // Process stages (snapshot of the process blueprint when the link was created): the stage a question affects is
  // the one that listed it as open, else the one that shares the most requirements with it.
  const stages = (data.platform?.process?.stages ?? []).map((st, i) => ({ ...st, n: i + 1 }));
  const stageOf = q => {
    if (!stages.length) return null;
    const direct = stages.find(st => (st.questions ?? []).includes(q.id));
    if (direct) return direct;
    let best = null, bestN = 0;
    for (const st of stages) { const n = (q.affects ?? []).filter(r => (st.requirements ?? []).includes(r)).length; if (n > bestN) { best = st; bestN = n; } }
    return best;
  };
  const isAns = q => !!answers[q.id]?.trim();
  const ExpandAll = ({ keys }) => keys.length > 1 ? (
    <button type="button" onClick={() => setOpenSet(o => { const all = keys.every(k => o.has(k)); const n = new Set(o); keys.forEach(k => all ? n.delete(k) : n.add(k)); return n; })}
      className="mb-2 text-xs font-semibold text-blue-300 hover:underline">{keys.every(k => openSet.has(k)) ? L.collapseAll : L.expandAll}</button>
  ) : null;

  const qCard = q => {
    const st = stageOf(q);
    return (
      <Fold key={q.id} tone={isAns(q) ? 'ok' : 'pending'} isOpen={isOpen(`q:${q.id}`)} onToggle={() => toggle(`q:${q.id}`)}
        title={<span><span className="font-mono text-slate-400 mr-1.5">{q.id}</span>{preview(q.text)}</span>}
        sub={<span className="inline-flex flex-wrap items-center gap-1.5 mt-0.5">
          <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-semibold ${KIND_CLS[q.kind] ?? KIND_CLS.ambiguity}`}>{L[q.kind] ?? q.kind}</span>
          {st && <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border border-blue-400/40 bg-blue-500/10 text-blue-200"><Flag size={10} />{L.stage} {st.n} · {st.title}</span>}
        </span>}
        right={isAns(q) ? L.answeredOne : L.toAnswer}>
        <p className="text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">{q.text}</p>
        {q.sources && <p className="text-xs text-slate-500">{L.sources}: {q.sources}</p>}
        {q.assumption && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 flex flex-wrap items-start gap-2">
            <p className="flex-1 min-w-0 text-amber-100/90"><Lightbulb size={12} className="inline mr-1 -mt-0.5 text-amber-400" /><span className="font-semibold">{L.assumption}:</span> {q.assumption}</p>
            {!done && !isAns(q) && (
              <button type="button" onClick={() => setAnswers(a => ({ ...a, [q.id]: L.assumptionOk(q.assumption) }))}
                className="rounded-lg border border-amber-400/50 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/10">{L.useAssumption}</button>
            )}
          </div>
        )}
        <textarea rows={3} value={answers[q.id] ?? ''} disabled={done} onChange={e => setAnswers(a => ({ ...a, [q.id]: e.target.value }))} placeholder={L.answerPh} className={`${field} disabled:opacity-70`} />
      </Fold>
    );
  };
  const totTone = done ? 'ok' : ansTone(nAnswered, qs.length);
  const [tBox, tTxt, TIc] = TONE[totTone];
  const stageGroups = stages.length ? [...stages.map(st => ({ key: `st:${st.n}`, st, qs: qs.filter(q => stageOf(q)?.n === st.n) })),
    { key: 'st:none', st: null, qs: qs.filter(q => !stageOf(q)) }].filter(g => g.qs.length) : [];
  const slides = [
    { id: 'start', label: L.start, Icon: HelpCircle, content: (
      <div>
        <div className={`rounded-xl border ${tBox} p-3 mb-3`}>
          <p className={`flex items-center gap-2 text-sm font-bold ${tTxt}`}><TIc size={16} />{done ? L.doneTitle : totTone === 'ok' ? L.stAll : nAnswered ? L.stSome(nAnswered, qs.length) : L.stNone}</p>
          <p className="text-sm text-slate-300 mt-1">{done ? L.doneMsg : L.intro}</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[[L.progress, `${nAnswered}/${qs.length}`, totTone], [L.nCats, cats.length, 'pending'], [lang === 'es' ? 'Días de vigencia' : 'Days left', daysLeft !== null ? Math.max(daysLeft, 0) : '—', daysLeft !== null && daysLeft <= 3 ? 'partial' : 'pending']].map(([l, v, t]) => (
            <div key={l} className={`rounded-xl border ${TONE[t][0]} p-2 text-center`}><p className={`text-lg font-bold ${TONE[t][1]}`}>{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
          ))}
        </div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mt-4 mb-2">{L.byCat}</p>
        {cats.map(a => {
          const Ic = AREA_ICON[a] ?? HelpCircle; const n = ofCat(a).length, d = doneOf(a); const t = ansTone(d, n);
          return (
            <button key={a} type="button" onClick={() => setSlide(`cat:${a}`)} className={`w-full text-left rounded-xl border ${TONE[t][0]} mb-2 p-3 flex items-center gap-3 hover:brightness-125`}>
              <span className={`w-8 h-8 rounded-lg flex items-center justify-center bg-slate-900/40 ${TONE[t][1]} flex-shrink-0`}><Ic size={15} /></span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-slate-100 truncate">{areaLabel(a)}</span>
                <span className="block mt-1 h-1.5 rounded-full bg-slate-500/20 overflow-hidden"><span className={`block h-full ${t === 'ok' ? 'bg-green-500' : 'bg-[#4F6EF7]'}`} style={{ width: `${n ? (d / n) * 100 : 0}%` }} /></span>
              </span>
              <span className={`text-xs font-semibold ${TONE[t][1]}`}>{d}/{n}</span>
              <ChevronRight size={14} className="text-slate-500" />
            </button>
          );
        })}
        {stageGroups.length > 0 && (
          <>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mt-4 mb-1">{L.byStage}</p>
            <p className="text-xs text-slate-400 mb-2">{L.procIntro}</p>
            <ExpandAll keys={stageGroups.map(g => g.key)} />
            {stageGroups.map(g => {
              const d = g.qs.filter(isAns).length;
              return (
                <Fold key={g.key} tone={ansTone(d, g.qs.length)} isOpen={isOpen(g.key)} onToggle={() => toggle(g.key)}
                  lead={g.st ? <span className={`mt-0.5 shrink-0 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center bg-slate-500/20 ${TONE[ansTone(d, g.qs.length)][1]}`}>{g.st.n}</span> : undefined}
                  title={g.st ? g.st.title : L.otherQ} sub={g.st?.summary ? preview(g.st.summary) : L.nQ(g.qs.length)} right={`${d}/${g.qs.length}`}>
                  {g.qs.map(q => (
                    <button key={q.id} type="button" onClick={() => { setSlide(`cat:${q.area || 'functional'}`); setOpenSet(o => new Set(o).add(`q:${q.id}`)); }}
                      className="w-full text-left flex items-start gap-2 rounded-lg px-2 py-1 hover:bg-white/5">
                      {isAns(q) ? <CheckCircle2 size={13} className="mt-0.5 text-green-400 shrink-0" /> : <HelpCircle size={13} className="mt-0.5 text-slate-400 shrink-0" />}
                      <span><span className="font-mono text-slate-400 mr-1">{q.id}</span>{preview(q.text)}</span>
                    </button>
                  ))}
                </Fold>
              );
            })}
          </>
        )}
        <p className="text-[11px] text-slate-500 mt-3">{L.hint}</p>
      </div>
    ) },
    ...cats.map(a => ({ id: `cat:${a}`, label: `${areaLabel(a)} · ${doneOf(a)}/${ofCat(a).length}`, Icon: AREA_ICON[a] ?? HelpCircle,
      content: <div><ExpandAll keys={ofCat(a).map(q => `q:${q.id}`)} />{ofCat(a).map(qCard)}</div> })),
  ];
  const cardH = Math.max(320, mainH - 56);

  return (
    <div className={dark ? 'arena-dark' : 'tr-light'} style={shell}>
      {!dark && <style>{LIGHT_CSS}</style>}
      {/* Side bar: logo and name of the platform, case information */}
      {!embedded && (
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
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{L.caseInfo}</p>
            <div className="space-y-2.5 text-sm">
              {infoRows.map(([l, v]) => (
                <div key={l}><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span><span className="block break-words text-slate-100">{v}</span></div>
              ))}
            </div>
            {cats.length > 1 && (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mt-4 mb-2">{L.byCat}</p>
                <div className="space-y-1">
                  {cats.map(a => (
                    <button key={a} type="button" onClick={() => setSlide(`cat:${a}`)} className={`w-full flex items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-white/5 ${slide === `cat:${a}` ? 'bg-white/10' : ''}`}>
                      <span className="flex-1 min-w-0 truncate text-slate-200">{areaLabel(a)}</span>
                      <span className={doneOf(a) === ofCat(a).length ? 'text-green-300' : 'text-slate-400'}>{doneOf(a)}/{ofCat(a).length}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </aside>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Fixed header */}
        <header className="flex-shrink-0 border-b border-white/10 bg-[#0B0F1A]/95">
          <div className={`px-4 ${embedded ? '' : 'sm:px-[72px]'} pt-3 pb-2`}>
            {backBtn && <div className="mb-1">{backBtn}</div>}
            <div className="flex items-center gap-3">
              {!embedded && <div className="sm:hidden" style={{ position: 'relative', zIndex: 0, isolation: 'isolate' }}><NovaLandingMark size={36} /></div>}
              <div className="min-w-0 flex-1">
                <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{L.title}{data.case_ref ? ` — ${data.case_ref}` : ''}</h1>
                <p className="text-xs text-slate-400 truncate">{data.case_title}{data.project ? ` · ${L.project} ${data.project}` : ''}{data.creator_name ? ` · ${L.from} ${data.creator_name}` : ''}</p>
              </div>
              <span className={`hidden sm:inline rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${done ? 'bg-green-500/15 text-green-300' : 'bg-[#4F6EF7]/15 text-blue-300'}`}>
                {done ? L.doneTitle : L.answered(nAnswered, qs.length)}</span>
              <button type="button" onClick={() => setShowInfo(v => !v)} className={`${embedded ? '' : 'sm:hidden'} text-xs text-blue-300 flex items-center gap-1`}>
                {showInfo ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{L.detail}</button>
            </div>
            {/* Case information on phones (on wider screens it is in the side bar) */}
            <div className={`${showInfo ? 'grid' : 'hidden'} ${embedded ? '' : 'sm:hidden'} grid-cols-2 gap-x-4 gap-y-1.5 mt-2 text-xs`}>
              {infoRows.map(([l, v]) => (
                <div key={l} className="min-w-0"><span className="text-slate-500 block text-[10px] uppercase tracking-wide">{l}</span><span className="text-slate-100 block break-words">{v}</span></div>
              ))}
            </div>
          </div>
        </header>

        <main ref={mainRef} className="flex-1 min-w-0 min-h-0 overflow-y-auto sm:overflow-hidden pt-3">
          {done && (
            <div className="mx-4 sm:mx-[72px] mb-3 rounded-xl border border-green-500/40 bg-green-500/10 p-3 flex items-start gap-2">
              <CheckCircle2 size={18} className="text-green-400 flex-shrink-0 mt-0.5" />
              <div><p className="text-sm font-semibold text-green-300">{L.doneTitle}</p><p className="text-xs text-slate-300">{L.doneMsg}</p></div>
            </div>
          )}
          <div className="px-2 sm:px-3">
            <CardCarousel slides={slides} active={slide ?? 'start'} onActiveChange={setSlide} height={done ? Math.max(320, cardH - 70) : cardH} />
          </div>
        </main>

        {/* Fixed footer: who answers, save and send */}
        {!done && (
          <footer className="flex-shrink-0 border-t border-white/10 bg-[#0B0F1A]/95">
            <div className={`px-3 ${embedded ? '' : 'sm:px-[72px]'} py-2 grid grid-cols-2 sm:flex sm:items-center gap-2`}>
              <input value={name} onChange={e => setName(e.target.value)} placeholder={L.name} className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={L.email} className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
              <button type="button" onClick={() => save(false)} disabled={!!busy} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-white/5 disabled:opacity-50 whitespace-nowrap">
                {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}{L.save}</button>
              <button type="button" onClick={() => save(true)} disabled={!!busy} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white hover:bg-[#3d5bea] disabled:opacity-50 whitespace-nowrap">
                {busy === 'send' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}{busy === 'send' ? L.sending : L.send}</button>
            </div>
            {msg && <p className={`px-4 ${embedded ? '' : 'sm:px-[72px]'} pb-2 -mt-1 text-xs ${msg.err ? 'text-red-300' : 'text-green-300'}`}>{msg.text}</p>}
          </footer>
        )}

        {/* Confirmation before sending: the person certifies that they finished and the answers are final */}
        {confirming && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(2,6,23,.6)' }} onClick={() => setConfirming(false)}>
            <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 p-5 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>
              <div className="flex items-center gap-2"><Send size={18} className="text-blue-300" /><h2 className="text-base font-bold text-slate-100">{L.confirmTitle}</h2></div>
              <div className="rounded-xl border border-white/10 bg-slate-800/60 p-3 text-sm text-slate-200 space-y-1">
                <p>{L.confirmCount(nAnswered, qs.length)}</p>
                {qs.length - nAnswered > 0 && <p className="text-amber-300">{L.confirmMissing(qs.length - nAnswered)}</p>}
                <p className="text-slate-400 text-xs">{L.confirmBy(name.trim())}</p>
              </div>
              <p className="text-xs text-slate-400">{L.confirmFinal}</p>
              <label className="flex items-start gap-2 text-sm text-slate-100 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={certified} onChange={e => setCertified(e.target.checked)} />
                <span>{L.certify}</span>
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setConfirming(false)} className="rounded-xl border border-white/15 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-white/5">{L.keepEditing}</button>
                <button type="button" onClick={() => save(true, true)} disabled={!certified || !!busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white hover:bg-[#3d5bea] disabled:opacity-50">
                  <Send size={14} />{L.confirmSendBtn}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
