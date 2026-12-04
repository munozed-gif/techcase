// /clean-core/:token — short Clean Core report for the customer (no login): the level of the requested solution,
// whether it meets what they asked, the justification per component and the alternatives. The customer accepts
// the result, can ask for the estimate of the alternatives, and on acceptance gets the pending questions
// (clean_core_respond opens the questions link). Same look as the questions link and the tech tests report.
import { useState, useEffect, useRef } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, HelpCircle, Layers, ListChecks, Loader2, ShieldCheck, ThumbsUp, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase.js";
import { NovaLandingMark } from "./LandingView.jsx";
import { NovaLogo } from "../components/Sidebar.jsx";
import { Tm } from "../components/BrandMark.jsx";
import { CardCarousel } from "../components/CardCarousel.jsx";
import { BG, BG_LIGHT, LIGHT_CSS, SIDEBAR_BG, usePublicTheme } from "../components/PublicPageTheme.js";
import { CLEAN_CORE_LEVELS } from "../lib/specAnalysisPolicy.js";
import { CC_LEVEL_CLS } from "../lib/cleanCoreCheck.js";

const T = {
  en: {
    title: 'Clean Core verification', page: 'Clean Core report',
    intro: 'We checked how the solution of your requirement fits SAP Clean Core (how much it stays on released, upgrade-safe extension points). Review the result and the justification and accept it to continue.',
    result: 'Result', justification: 'Justification', alternatives: 'Alternatives', accept: 'Acceptance',
    level: 'Level', requested: 'What you requested', reqLevel: 'Requested level', possibly: 'possibly',
    yes: 'Meets the Clean Core level you requested', no: 'Does not reach the Clean Core level you requested', not_stated: 'No Clean Core level was stated in the request',
    verifiedIn: (e, c) => `Verified in your SAP system ${e}${c ? ` (client ${c})` : ''}`, notLive: 'Analysis of the documents (not verified in the system)',
    inferred: 'Inferred — not confirmed in the system', levels: 'Clean Core levels',
    noAlt: 'There are no alternatives with another level for this requirement.', altIntro: 'Other ways to meet the same need. Accepting the result does not choose an alternative; you can ask for their estimate.',
    pros: 'Advantages', cons: 'Disadvantages',
    wantEst: 'I want to receive the estimate of these alternatives', whichAlt: 'Which ones?',
    questions: n => `After accepting you will get access to the ${n} pending question(s) of the requirement.`,
    comment: 'Comment (optional)', name: 'Your name', email: 'Your e-mail (optional)', acceptBtn: 'Accept the result', sending: 'Sending…',
    nameReq: 'Please enter your name to accept.', confirm: 'Accept the Clean Core result of this requirement?',
    doneTitle: 'Result accepted', doneMsg: (n, d) => `Accepted by ${n}${d ? ` on ${d}` : ''}. Thank you.`, estAsked: 'You asked for the estimate of the alternatives.',
    goQuestions: 'Answer the pending questions', qDone: 'The pending questions were already answered.',
    notFound: 'Link not found', notFoundMsg: 'This link does not exist, was revoked or has expired.', contact: 'If you think this is a mistake, contact the team that sent you the link.',
    caseInfo: 'Case information', case: 'Case', project: 'Project', sapArea: 'SAP area', priority: 'Priority', consultants: 'Consultant(s)',
    from: 'Sent by', sentOn: 'Sent on', validUntil: 'Link valid until', detail: 'Detail', components: 'Components',
    priorities: { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical', urgent: 'Urgent' },
    action: { create: 'new', change: 'changed', use: 'used' },
    evaluated: 'What was evaluated', wantProposal: 'I want to receive a proposal to have this requirement served', proposalAsked: 'You asked for a proposal.',
    limitedNote: 'This report summarizes the evaluation. The technical detail, the solution and the estimate are delivered once the requirement is assigned.',
    confidential: b => `Analysis prepared by ${b} for the exclusive use of the recipient; it may not be passed on to third parties.`,
  },
  es: {
    title: 'Verificación Clean Core', page: 'Informe Clean Core',
    intro: 'Verificamos cómo encaja la solución de su requerimiento en SAP Clean Core (cuánto se apoya en puntos de extensión liberados y seguros ante actualizaciones). Revise el resultado y su justificación y acéptelo para continuar.',
    result: 'Resultado', justification: 'Justificación', alternatives: 'Alternativas', accept: 'Aceptación',
    level: 'Nivel', requested: 'Lo que ustedes solicitaron', reqLevel: 'Nivel solicitado', possibly: 'posible',
    yes: 'Cumple el nivel Clean Core que ustedes solicitaron', no: 'No alcanza el nivel Clean Core que ustedes solicitaron', not_stated: 'La solicitud no indicó un nivel Clean Core',
    verifiedIn: (e, c) => `Verificado en su sistema SAP ${e}${c ? ` (mandante ${c})` : ''}`, notLive: 'Análisis de los documentos (no verificado en el sistema)',
    inferred: 'Inferido — no confirmado en el sistema', levels: 'Niveles Clean Core',
    noAlt: 'No hay alternativas con otro nivel para este requerimiento.', altIntro: 'Otras formas de cubrir la misma necesidad. Aceptar el resultado no elige una alternativa; puede pedirnos su estimación.',
    pros: 'Ventajas', cons: 'Desventajas',
    wantEst: 'Quiero recibir la estimación de estas alternativas', whichAlt: '¿Cuáles?',
    questions: n => `Al aceptar tendrá acceso a las ${n} pregunta(s) pendientes del requerimiento.`,
    comment: 'Comentario (opcional)', name: 'Su nombre', email: 'Su correo (opcional)', acceptBtn: 'Aceptar el resultado', sending: 'Enviando…',
    nameReq: 'Ingrese su nombre para aceptar.', confirm: '¿Aceptar el resultado Clean Core de este requerimiento?',
    doneTitle: 'Resultado aceptado', doneMsg: (n, d) => `Aceptado por ${n}${d ? ` el ${d}` : ''}. Gracias.`, estAsked: 'Pidió la estimación de las alternativas.',
    goQuestions: 'Responder las preguntas pendientes', qDone: 'Las preguntas pendientes ya fueron respondidas.',
    notFound: 'Enlace no encontrado', notFoundMsg: 'Este enlace no existe, fue revocado o venció.', contact: 'Si cree que es un error, contacte al equipo que le envió el enlace.',
    caseInfo: 'Información del caso', case: 'Caso', project: 'Proyecto', sapArea: 'Área SAP', priority: 'Prioridad', consultants: 'Consultor(es)',
    from: 'Enviado por', sentOn: 'Fecha de envío', validUntil: 'Enlace válido hasta', detail: 'Detalle', components: 'Componentes',
    priorities: { low: 'Baja', medium: 'Media', high: 'Alta', critical: 'Crítica', urgent: 'Urgente' },
    action: { create: 'nuevo', change: 'modificado', use: 'utilizado' },
    evaluated: 'Aspectos evaluados', wantProposal: 'Quiero recibir una propuesta para que atiendan este requerimiento', proposalAsked: 'Pidió una propuesta.',
    limitedNote: 'Este informe resume la evaluación. El detalle técnico, la solución y la estimación se entregan una vez asignado el requerimiento.',
    confidential: b => `Análisis elaborado por ${b} para uso exclusivo del destinatario; no puede entregarse a terceros.`,
  },
};
const tile = "rounded-xl border border-white/15 bg-slate-700/40 p-3 shadow-sm";
const field = "w-full rounded-xl border border-white/10 bg-slate-900 p-2 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-[#4F6EF7]";

export default function CleanCoreReportView({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [comment, setComment] = useState('');
  const [wantEst, setWantEst] = useState(false);
  const [alts, setAlts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [slide, setSlide] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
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

  const load = () => supabase.rpc('clean_core_by_token', { p_token: token }).then(({ data: d, error: e }) => {
    if (e || !d || d.expired && d.status !== 'accepted') { setError(true); return; }
    setData(d);
    if (d.customer_name) setName(d.customer_name);
  });
  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const r = data.report ?? {};
  const done = data.status === 'accepted';
  const comps = r.components ?? [];
  const alternatives = r.alternatives ?? [];
  const limited = r.version === 'limited';
  const lvName = l => CLEAN_CORE_LEVELS[l]?.[lang === 'es' ? 1 : 0] ?? '';
  const badge = (l, big) => l ? <span className={`inline-flex items-center justify-center rounded-lg border font-bold flex-shrink-0 ${big ? 'w-14 h-14 text-2xl' : 'w-7 h-7 text-sm'} ${CC_LEVEL_CLS[l] ?? ''}`}>{l}</span> : null;
  const comp = r.complies === 'yes' ? { Icon: CheckCircle2, cls: 'text-green-300' } : r.complies === 'no' ? { Icon: XCircle, cls: 'text-red-300' } : { Icon: AlertTriangle, cls: 'text-slate-400' };
  const daysLeft = data.expires_at ? Math.ceil((new Date(data.expires_at) - Date.now()) / 86400000) : null;
  const brand = data.platform?.name || 'Arena Solutions Platform';
  const fmtD = iso => (iso ? new Date(iso).toLocaleDateString(loc) : null);
  const infoRows = [
    [L.case, `${data.case_ref ? data.case_ref + ' — ' : ''}${data.case_title ?? ''}`], [L.project, data.project], [L.sapArea, data.area_sap],
    [L.priority, L.priorities[data.priority] ?? data.priority], [L.consultants, (data.consultants ?? []).join(', ') || null],
    [L.from, data.creator_name], [L.sentOn, fmtD(data.sent_at || data.created_at)],
    [L.validUntil, data.expires_at && !done ? `${fmtD(data.expires_at)}${daysLeft !== null ? ` (${Math.max(daysLeft, 0)} d)` : ''}` : null],
    [L.level, r.level ? `${r.level} — ${lvName(r.level)}` : null],
  ].filter(([, v]) => v);

  async function accept() {
    setMsg(null);
    if (!name.trim()) { setMsg(L.nameReq); return; }
    if (!window.confirm(L.confirm)) return;
    setBusy(true);
    const { data: res, error: e } = await supabase.rpc('clean_core_respond', { p_token: token, p_name: name, p_email: email || null,
      p_want_estimates: wantEst, p_alternatives: wantEst ? alts : [], p_comment: comment || null });
    setBusy(false);
    if (e) { setMsg(e.message); return; }
    await load();
    setSlide(res?.questions_token ? 'accept' : slide);
  }

  const slides = [
    { id: 'result', label: L.result, Icon: ShieldCheck, content: (
      <div className="space-y-3">
        <p className="text-sm text-slate-300">{L.intro}</p>
        <div className={`${tile} flex items-center gap-4`}>
          {badge(r.level, true)}
          <div className="min-w-0">
            <p className="text-base font-bold text-slate-100">{L.level} {r.level} — {lvName(r.level)}</p>
            {r.possible && <p className="text-xs text-amber-300">{L.possibly}: {r.possible} — {lvName(r.possible)}</p>}
            <p className={`text-sm flex items-center gap-1.5 mt-1 ${comp.cls}`}><comp.Icon size={15} />{L[r.complies] ?? L.not_stated}</p>
            <p className="text-[11px] text-slate-500 mt-1">{r.live ? L.verifiedIn(r.env ?? '', r.client) : L.notLive}{r.at ? ` · ${fmtD(r.at)}` : ''}</p>
          </div>
        </div>
        {r.requested && <div className={tile}><p className="text-[11px] uppercase tracking-wide text-slate-400 mb-1">{L.requested}{r.requested_level ? ` · ${L.reqLevel} ${r.requested_level}` : ''}</p><p className="text-sm text-slate-200">{r.requested}</p></div>}
        {r.summary && <p className="text-sm text-slate-200 whitespace-pre-wrap">{r.summary}</p>}
        {r.conclusion && <p className="text-sm font-semibold text-slate-100">{r.conclusion}</p>}
        {limited && <p className="text-xs text-amber-300">{L.limitedNote}</p>}
        <div className="grid grid-cols-3 gap-2">
          {[[L.components, comps.length], [L.alternatives, alternatives.length], [lang === 'es' ? 'Preguntas pendientes' : 'Pending questions', data.pending_questions ?? 0]].map(([l, v]) => (
            <div key={l} className="rounded-xl border border-white/10 p-2 text-center"><p className="text-lg font-bold">{v}</p><p className="text-[11px] text-slate-400">{l}</p></div>
          ))}
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">{L.levels}</p>
          <div className="space-y-1">
            {Object.keys(CLEAN_CORE_LEVELS).map(k => (
              <div key={k} className={`flex items-start gap-2 text-xs ${k === r.level ? 'text-slate-100' : 'text-slate-400'}`}>{badge(k)}<span className="pt-1">{lvName(k)}</span></div>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-slate-500">{L.confidential(brand)}</p>
      </div>
    ) },
    { id: 'just', label: `${limited ? L.evaluated : L.justification} · ${comps.length}`, Icon: Layers, content: (
      <div>
        {comps.map((c, i) => (
          <div key={i} className={`${tile} mb-2 flex items-start gap-3`}>
            {badge(c.level)}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-100 break-words"><span className={limited ? '' : 'font-mono'}>{c.name}</span>{c.action && L.action[c.action] ? <span className="ml-2 text-[11px] font-normal text-slate-400">{L.action[c.action]}</span> : null}</p>
              <p className="text-xs text-slate-300 mt-1">{c.basis}</p>
              {!c.certain && <p className="text-[11px] text-amber-300 mt-1">{L.inferred}</p>}
            </div>
          </div>
        ))}
      </div>
    ) },
    { id: 'alts', label: `${L.alternatives} · ${alternatives.length}`, Icon: ListChecks, content: (
      <div>
        <p className="text-sm text-slate-300 mb-2">{alternatives.length ? L.altIntro : L.noAlt}</p>
        {alternatives.map(a => (
          <div key={a.id} className={`${tile} mb-2`}>
            <div className="flex items-center gap-2">{badge(a.level)}<span className="font-mono text-xs text-slate-400">{a.id}</span><span className="text-sm font-semibold text-slate-100">{a.title}</span></div>
            {a.description && <p className="text-sm text-slate-300 mt-1.5">{a.description}</p>}
            {a.pros && <p className="text-xs text-green-300 mt-1"><b>{L.pros}:</b> {a.pros}</p>}
            {a.cons && <p className="text-xs text-red-300 mt-0.5"><b>{L.cons}:</b> {a.cons}</p>}
          </div>
        ))}
      </div>
    ) },
    { id: 'accept', label: L.accept, Icon: ThumbsUp, content: done ? (
      <div className="space-y-3">
        <div className="rounded-xl border border-green-500/40 bg-green-500/10 p-3 flex items-start gap-2">
          <CheckCircle2 size={18} className="text-green-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-green-300">{L.doneTitle}</p>
            <p className="text-xs text-slate-300">{L.doneMsg(data.customer_name, fmtD(data.decided_at))}</p>
            {data.want_estimates && <p className="text-xs text-slate-300 mt-1">{limited ? L.proposalAsked : <>{L.estAsked}{(data.estimate_alternatives ?? []).length ? ` (${data.estimate_alternatives.join(', ')})` : ''}</>}</p>}
            {data.customer_comment && <p className="text-xs text-slate-400 mt-1">“{data.customer_comment}”</p>}
          </div>
        </div>
        {data.questions_token && (data.questions_status === 'answered'
          ? <p className="text-sm text-slate-300">{L.qDone}</p>
          : <a href={`/questions/${data.questions_token}`} className="inline-flex items-center gap-2 rounded-xl bg-[#4F6EF7] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#3d5bea]"><HelpCircle size={16} />{L.goQuestions}</a>)}
      </div>
    ) : (
      <div className="space-y-3">
        {limited ? (
          <div className={tile}>
            <label className="flex items-center gap-2 text-sm text-slate-100 cursor-pointer">
              <input type="checkbox" checked={wantEst} onChange={e => setWantEst(e.target.checked)} />{L.wantProposal}
            </label>
          </div>
        ) : alternatives.length > 0 && (
          <div className={tile}>
            <label className="flex items-center gap-2 text-sm text-slate-100 cursor-pointer">
              <input type="checkbox" checked={wantEst} onChange={e => { setWantEst(e.target.checked); if (e.target.checked && !alts.length) setAlts(alternatives.map(a => a.id)); }} />{L.wantEst}
            </label>
            {wantEst && alternatives.length > 1 && (
              <div className="mt-2 pl-6 space-y-1">
                <p className="text-[11px] text-slate-400">{L.whichAlt}</p>
                {alternatives.map(a => (
                  <label key={a.id} className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={alts.includes(a.id)} onChange={() => setAlts(x => (x.includes(a.id) ? x.filter(y => y !== a.id) : [...x, a.id]))} />{a.id} · {a.title} ({L.level} {a.level})
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        {data.pending_questions > 0 && <p className="text-sm text-slate-300 flex items-start gap-2"><HelpCircle size={15} className="text-blue-300 mt-0.5 flex-shrink-0" />{L.questions(data.pending_questions)}</p>}
        <textarea rows={3} value={comment} onChange={e => setComment(e.target.value)} placeholder={L.comment} className={field} />
        {limited && <p className="text-xs text-amber-300">{L.limitedNote}</p>}
      </div>
    ) },
  ];
  const cardH = Math.max(320, mainH - 56);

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
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">{L.caseInfo}</p>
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
                <h1 className="text-base sm:text-lg font-bold leading-tight truncate">{L.title}{data.case_ref ? ` — ${data.case_ref}` : ''}</h1>
                <p className="text-xs text-slate-400 truncate">{data.case_title}{data.project ? ` · ${L.project} ${data.project}` : ''}{data.creator_name ? ` · ${L.from} ${data.creator_name}` : ''}</p>
              </div>
              <span className={`hidden sm:inline rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap ${done ? 'bg-green-500/15 text-green-300' : 'bg-[#4F6EF7]/15 text-blue-300'}`}>
                {done ? L.doneTitle : `${L.level} ${r.level ?? '?'}`}</span>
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
            <CardCarousel slides={slides} active={slide ?? (done ? 'accept' : 'result')} onActiveChange={setSlide} height={cardH} />
          </div>
        </main>

        {!done && (
          <footer className="flex-shrink-0 border-t border-white/10 bg-[#0B0F1A]/95">
            <div className="px-3 sm:px-[72px] py-2 grid grid-cols-2 sm:flex sm:items-center gap-2">
              <input value={name} onChange={e => setName(e.target.value)} placeholder={L.name} className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={L.email} className="flex-1 min-w-0 rounded-xl border border-white/10 bg-slate-900 p-2 text-sm" />
              <button type="button" onClick={accept} disabled={busy} className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4F6EF7] px-4 py-2 text-sm font-bold text-white hover:bg-[#3d5bea] disabled:opacity-50 whitespace-nowrap">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <ThumbsUp size={14} />}{busy ? L.sending : L.acceptBtn}</button>
            </div>
            {msg && <p className="px-4 sm:px-[72px] pb-2 -mt-1 text-xs text-red-300">{msg}</p>}
          </footer>
        )}
      </div>
    </div>
  );
}
