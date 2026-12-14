// Questions for the customer (src/lib/questions.js): the list the analysis finds, edited by the
// consultants, answered by the customer on /questions/:token or recorded by hand.
import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { HelpCircle, RefreshCw, Plus, Send, Copy, Check, Ban, Undo2, ChevronDown, ChevronRight, Database } from "lucide-react";
import { usePersistedOpen, SectionHeader } from "./SpecRequirements.jsx";
import { RecipientsLine } from "./CleanCoreCheckPanel.jsx";
import { Q_KINDS, Q_KIND_LABEL, qAreaKeys, qAreaName as qAreaNameBase, areaOf as areaOfBase, askableQuestions, liveQuestions, openQuestions } from "../lib/questions.js";

// Textarea that grows with its text (no inner scroll, nothing cut off).
function AutoTextarea({ value, onChange, className = '', minRows = 2, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={ref} rows={minRows} value={value} onChange={onChange} className={`resize-none overflow-hidden ${className}`} {...rest} />;
}

const kindName = (k, lang) => (Q_KIND_LABEL[k] ?? [k, k])[lang === 'es' ? 1 : 0];

// ── Links to questions (Q-07) from anywhere: requirements, coverage notes, reviews ──
const QREF_RE = /\b(?:Q|REQ)-\d{1,3}\b/g;
/** Ask the specification screen to show question `id` (opens its panel and scrolls to it). */
export function openQuestion(id) {
  try { window.dispatchEvent(new CustomEvent('arena:open-question', { detail: { id } })); } catch { /* ignore */ }
}
/** Same for a requirement of the checklist (REQ-06). */
export function openRequirement(id) {
  try { window.dispatchEvent(new CustomEvent('arena:open-question', { detail: { id, kind: 'req' } })); } catch { /* ignore */ }
}
const openRef = id => (id.startsWith('REQ-') ? openRequirement(id) : openQuestion(id));
/** References (Q-07, REQ-06) mentioned in a text, without repeats. */
export const refsIn = t => [...new Set(String(t ?? '').match(QREF_RE) ?? [])];
/** Text where every "Q-07" / "REQ-06" becomes a link to that question / requirement. */
export function QRefText({ text, className = '' }) {
  const t = String(text ?? '');
  const parts = [];
  let last = 0, m;
  QREF_RE.lastIndex = 0;
  while ((m = QREF_RE.exec(t))) {
    if (m.index > last) parts.push(t.slice(last, m.index));
    const id = m[0];
    parts.push(<button key={`${id}-${m.index}`} type="button" onClick={e => { e.preventDefault(); e.stopPropagation(); openRef(id); }}
      className="font-mono font-semibold text-violet-700 dark:text-violet-300 underline decoration-dotted underline-offset-2 hover:text-violet-900">{id}</button>);
    last = m.index + id.length;
  }
  if (last < t.length) parts.push(t.slice(last));
  return <span className={className}>{parts}</span>;
}
/** For rendered markdown (HTML): turn "Q-07" into links handled by onQRefClick. */
export const linkQRefsHtml = html => String(html ?? '').replace(/(>[^<]*)/g, seg => seg.replace(QREF_RE, id => `<a href="#${id}" data-qref="${id}" class="qref">${id}</a>`));
export function onQRefClick(e) {
  const a = e.target?.closest?.('[data-qref]');
  if (!a) return;
  e.preventDefault();
  openRef(a.getAttribute('data-qref'));
}
const STATUS_CLS = {
  open: 'bg-amber-50 text-amber-700 border-amber-200', answered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  acknowledged: 'bg-blue-50 text-blue-700 border-blue-200', discarded: 'bg-gray-50 text-gray-500 border-gray-200',
};

export function QuestionsPanel({ questions, onChange, onExtract, loading, error, warning, areas, canEdit, state, L, lang, who, links, onSendLink, onCopyLink, onRevokeLink, copiedId, onVerifySap, sapCheck, sendCard }) {
  const [open, setOpen] = usePersistedOpen('genctx2_questions_open', false);
  // The send card opens inside this panel: expand it and bring the card into view.
  const sendRef = useRef(null);
  useEffect(() => {
    if (!sendCard) return;
    setOpen(true);
    setTimeout(() => sendRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  }, [sendCard?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Areas from Settings → Spec quality (spec_analysis_policy.question_areas); defaults when not given.
  const qAreaName = (a, lg) => qAreaNameBase(a, lg, areas);
  const areaOf = q => areaOfBase(q, areas);
  const [answerFor, setAnswerFor] = useState(null);
  const [answer, setAnswer] = useState('');
  const [confirmMode, setConfirmMode] = useState(false);   // answer box opened by "Confirm assumption"
  const [confirmedBy, setConfirmedBy] = useState('');
  const startAnswer = q => { setAnswerFor(q.id); setAnswer(''); setConfirmMode(false); setConfirmedBy(''); };
  const startConfirm = q => { setAnswerFor(q.id); setAnswer(q.assumption ?? ''); setConfirmMode(true); setConfirmedBy(''); };
  const list = questions ?? [];
  const upd = (id, patch) => onChange(list.map(q => (q.id === id ? { ...q, ...patch } : q)));
  const stamp = () => ({ by: who?.id ?? null, name: who?.name ?? null, at: new Date().toISOString() });
  const statusTxt = s => ({ open: L('Open', 'Abierta'), answered: L('Answered', 'Respondida'), acknowledged: L('Assumption accepted', 'Supuesto aceptado'), discarded: L('Discarded', 'Descartada') })[s] ?? s;
  const nextId = () => `Q-${String(Math.max(0, ...list.map(q => Number(String(q.id).replace(/\D/g, '')) || 0)) + 1).padStart(2, '0')}`;
  const nOpen = openQuestions(list).length;
  const [areaFilter, setAreaFilter] = useState(null);
  const askable = askableQuestions(list);
  const byArea = qAreaKeys(areas).map(a => ({ area: a, n: askable.filter(q => areaOf(q) === a).length, total: liveQuestions(list).filter(q => areaOf(q) === a).length })).filter(x => x.total > 0);
  const AREA_CLS = { functional: 'bg-blue-50 text-blue-700 border-blue-200', abap: 'bg-violet-50 text-violet-700 border-violet-200', basis: 'bg-slate-100 text-slate-700 border-slate-300',
    security: 'bg-red-50 text-red-700 border-red-200', integration: 'bg-teal-50 text-teal-700 border-teal-200', data: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    testing: 'bg-amber-50 text-amber-700 border-amber-200', management: 'bg-gray-100 text-gray-700 border-gray-300' };
  const areaCls = a => AREA_CLS[a] ?? 'bg-gray-50 text-gray-700 border-gray-200';
  const shown = areaFilter ? list.filter(q => areaOf(q) === areaFilter) : list;
  const [flash, setFlash] = useState(null);
  // Folded cards (all folded by default): 'pend', 'pend:<area>', 'pq:<id>', 'area:<area>', 'q:<id>'.
  const [openK, setOpenK] = useState(() => new Set());
  const isK = k => openK.has(k);
  const tog = k => setOpenK(o => { const n = new Set(o); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const listRef = useRef(list); listRef.current = list;
  const qOpen = q => isK(`q:${q.id}`) || answerFor === q.id || flash === q.id;
  const preview = t => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > 140 ? `${x.slice(0, 140)}…` : x; };
  const isDone = q => q.status === 'answered' || q.status === 'discarded';
  const groupCls = (d, n) => (n && d === n ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-500/30 dark:bg-emerald-500/5'
    : d ? 'border-amber-200 bg-amber-50/30 dark:border-amber-500/30 dark:bg-amber-500/5' : 'border-gray-200 dark:border-white/10');
  useEffect(() => {
    const onFocus = e => {
      const id = e.detail?.id;
      if (!id) return;
      const fq = listRef.current.find(x => x.id === id);
      setOpenK(o => { const n = new Set(o); n.add(`q:${id}`); if (fq) n.add(`area:${areaOfBase(fq, areas)}`); return n; });
      setOpen(true); setAreaFilter(null); setFlash(id);
      setTimeout(() => document.getElementById(`q-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
      setTimeout(() => setFlash(f => (f === id ? null : f)), 2600);
    };
    window.addEventListener('arena:focus-question', onFocus);
    return () => window.removeEventListener('arena:focus-question', onFocus);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
      <SectionHeader Icon={HelpCircle} title={L('Questions for the customer', 'Preguntas para el cliente')}
        detail={liveQuestions(list).length ? `${liveQuestions(list).length - askableQuestions(list).length}/${liveQuestions(list).length} ${L('answered', 'respondidas')}${askableQuestions(list).length ? ` · ${askableQuestions(list).length} ${L('pending', 'pendientes')}` : ''}` : null}
        pill={loading ? L('Looking…', 'Buscando…') : state === 'fresh' ? L('Current', 'Al día') : state === 'outdated' ? L('Outdated', 'Desactualizado') : L('Not run', 'Sin ejecutar')} pillTone={loading ? 'running' : state === 'fresh' ? 'ok' : state === 'outdated' ? 'warn' : 'muted'}
        open={open} onToggle={() => setOpen(o => !o)}
        actions={[
          canEdit && onVerifySap && openQuestions(list).length > 0 && { Icon: Database, title: L('Check the open questions in the connected SAP system (what the system answers is not sent to the customer)', 'Verificar las preguntas abiertas en el sistema SAP conectado (lo que responde el sistema no se envía al cliente)'), onClick: onVerifySap, loading: sapCheck === 'running' },
          canEdit && askable.length > 0 && { Icon: Send, title: L('Send all the unanswered questions (recipients, copy link, e-mail)', 'Enviar todas las preguntas sin responder (destinatarios, copiar enlace, correo)'), onClick: () => onSendLink(null) },
          canEdit && { Icon: RefreshCw, title: list.length ? L('Look for questions again', 'Buscar preguntas de nuevo') : L('Find questions', 'Buscar preguntas'), onClick: onExtract, loading, primary: true },
        ]} />
      {open && sendCard && <div ref={sendRef} className="scroll-mt-4">{sendCard}</div>}
      {error && <p className="text-xs text-red-500">{error}</p>}
      {sapCheck === 'running' && <p className="text-xs text-blue-700 dark:text-blue-300">{L('Checking the open questions in SAP…', 'Verificando las preguntas abiertas en SAP…')}</p>}
      {sapCheck && sapCheck !== 'running' && (
        <p className={`text-[11px] rounded-lg px-2 py-1 border ${sapCheck.error || sapCheck.skipped ? 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-900/20 dark:border-amber-800' : 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-900/20 dark:border-emerald-800'}`}>
          <Database size={11} className="inline mr-1 -mt-0.5" />
          {sapCheck.error ? `${L('SAP check of the questions failed', 'La verificación SAP de las preguntas falló')}: ${sapCheck.error}`
            : sapCheck.skipped ? `${L('Questions not checked in SAP', 'Preguntas no verificadas en SAP')}: ${sapCheck.skipped}`
            : L(`Checked in SAP${sapCheck.env ? ` (${sapCheck.env})` : ''}: ${sapCheck.resolved} answered by the system, ${sapCheck.refuted} discarded (wrong premise), ${sapCheck.partial} reduced to what the customer must say.`,
                `Verificadas en SAP${sapCheck.env ? ` (${sapCheck.env})` : ''}: ${sapCheck.resolved} respondidas por el sistema, ${sapCheck.refuted} descartadas (premisa errónea), ${sapCheck.partial} reducidas a lo que debe decir el cliente.`)}
        </p>
      )}
      {warning && <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg px-2 py-1">{warning}</p>}
      {open && byArea.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-gray-500">{L('By area (answered / total) — filter the list, or send each area its own link with its pending questions:', 'Por área (respondidas / total) — filtra la lista, o envía a cada área su propio enlace con sus preguntas pendientes:')}</p>
          <div className="flex flex-wrap gap-1.5">
            {byArea.map(x => (
              <span key={x.area} className={`inline-flex items-center rounded-lg border text-[11px] overflow-hidden ${areaCls(x.area)} ${areaFilter === x.area ? 'ring-2 ring-blue-300' : ''}`}>
                <button onClick={() => { setAreaFilter(f => (f === x.area ? null : x.area)); setOpen(true); }} className="px-2 py-1 font-semibold inline-flex items-center gap-1"
                  title={L(`${x.total - x.n} of ${x.total} answered · ${x.n} pending`, `${x.total - x.n} de ${x.total} respondidas · ${x.n} pendientes`)}>
                  {x.n === 0 && <Check size={11} />}{qAreaName(x.area, lang)} · {x.total - x.n}/{x.total}
                </button>
                {canEdit && x.n > 0 && (
                  <button onClick={() => onSendLink(x.area)} title={L(`Send the ${x.n} unanswered ${qAreaName(x.area, lang)} questions`, `Enviar las ${x.n} preguntas sin responder de ${qAreaName(x.area, lang)}`)}
                    className="px-1.5 py-1 border-l border-current/20 hover:bg-white/60 inline-flex items-center gap-1"><Send size={11} />{L(`Link (${x.n} pending)`, `Enlace (${x.n} pend.)`)}</button>
                )}
              </span>
            ))}
            {areaFilter && <button onClick={() => setAreaFilter(null)} className="text-[11px] underline text-gray-500">{L('Show all', 'Ver todas')}</button>}
          </div>
        </div>
      )}
      {open && askable.length > 0 && (
        <div className="rounded-lg border border-gray-100 bg-gray-50/60 dark:bg-white/[0.04] dark:border-white/10 p-2.5 space-y-2.5">
          <button type="button" onClick={() => tog('pend')} className="w-full flex items-center gap-1.5 text-left">
            {isK('pend') ? <ChevronDown size={13} className="text-gray-400" /> : <ChevronRight size={13} className="text-gray-400" />}
            <span className="text-[11px] font-semibold text-gray-600 dark:text-white/60 uppercase tracking-wide">{L(`Pending by area · ${askable.length} of ${liveQuestions(list).length}`, `Pendientes por área · ${askable.length} de ${liveQuestions(list).length}`)}</span>
          </button>
          {isK('pend') && byArea.filter(x => x.n > 0).map(x => (
            <div key={x.area} className="rounded-lg border border-gray-200 dark:border-white/10 bg-white/60 dark:bg-white/[0.02] p-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => tog(`pend:${x.area}`)} className="text-gray-400">{isK(`pend:${x.area}`) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${areaCls(x.area)}`}>{qAreaName(x.area, lang)}</span>
                <span className="text-[11px] text-gray-500 dark:text-white/50">{L(`${x.total - x.n}/${x.total} answered · ${x.n} pending`, `${x.total - x.n}/${x.total} respondidas · ${x.n} pendientes`)}</span>
                {canEdit && (
                  <button onClick={() => onSendLink(x.area)} className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:underline"><Send size={11} />{L('Link for this area', 'Enlace para esta área')}</button>
                )}
              </div>
              {isK(`pend:${x.area}`) && <ul className="space-y-1">
                {askable.filter(q => areaOf(q) === x.area).map(q => (
                  <li key={q.id} className="text-xs bg-white border border-gray-100 dark:bg-gray-900/70 dark:border-white/10 rounded-lg overflow-hidden">
                    <div className="flex flex-wrap items-center gap-2 px-2 py-1.5 border-b border-gray-100 dark:border-white/10 bg-gray-50/70 dark:bg-white/[0.03]">
                      <button type="button" onClick={() => tog(`pq:${q.id}`)} className="inline-flex items-center gap-1 font-mono font-semibold text-gray-500 dark:text-white/50">
                        {isK(`pq:${q.id}`) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{q.id}</button>
                      <span className={`px-1 py-0.5 rounded border text-[10px] font-semibold ${STATUS_CLS[q.status] ?? STATUS_CLS.open}`}>{statusTxt(q.status)}</span>
                      {canEdit && <span className="ml-auto flex flex-wrap gap-1">
                        <button onClick={() => { setAreaFilter(x.area); startAnswer(q); }} className="px-1.5 py-0.5 text-[10px] rounded border border-gray-200 text-gray-600 hover:bg-gray-50 dark:border-white/15 dark:text-white/70 dark:hover:bg-white/5">{L('Answer', 'Responder')}</button>
                        {q.assumption?.trim() && <button onClick={() => { setAreaFilter(x.area); startConfirm(q); }} className="px-1.5 py-0.5 text-[10px] rounded border border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-400/40 dark:text-violet-300 dark:hover:bg-violet-500/10 whitespace-nowrap">{L('Confirm assumption', 'Confirmar supuesto')}</button>}
                      </span>}
                    </div>
                    {!isK(`pq:${q.id}`) && <button type="button" onClick={() => tog(`pq:${q.id}`)} className="w-full text-left px-2.5 py-1.5 text-gray-500 dark:text-white/55 truncate">{preview(q.text)}</button>}
                    {isK(`pq:${q.id}`) && <div className="px-2.5 py-2 text-gray-700 dark:text-white/85 leading-relaxed">
                      <QRefText text={q.text} />
                      {q.assumption ? <div className="mt-1.5 pt-1.5 border-t border-dashed border-gray-200 dark:border-white/10 text-[11px] text-gray-500 dark:text-white/55"><span className="font-semibold">{L('Assumption', 'Supuesto')}:</span> <QRefText text={q.assumption} /></div> : null}
                    </div>}
                  </li>
                ))}
              </ul>}
            </div>
          ))}
        </div>
      )}
      {open && (links ?? []).length > 0 && (
        <div className="space-y-1">
          {links.map(l => {
            const n = Object.keys(l.answers ?? {}).length;
            return (
              <div key={l.id} className="flex flex-wrap items-center gap-2 text-[11px] px-2 py-1.5 rounded-lg bg-gray-50 border border-gray-100">
                <span className={`px-1.5 py-0.5 rounded-full font-semibold ${l.status === 'answered' ? 'bg-emerald-100 text-emerald-700' : l.status === 'revoked' ? 'bg-gray-200 text-gray-500' : 'bg-blue-100 text-blue-700'}`}>
                  {l.status === 'answered' ? L('Answered', 'Respondido') : l.status === 'revoked' ? L('Revoked', 'Revocado') : L('Waiting for the customer', 'Esperando al cliente')}
                </span>
                {l.platform?.area && <span className={`px-1.5 py-0.5 rounded border font-semibold ${areaCls(l.platform.area)}`}>{l.platform.area_label?.[lang === 'es' ? 1 : 0] || qAreaName(l.platform.area, lang)}</span>}
                <span className="text-gray-600 flex-1">{l.sent_at ? `${L('E-mailed', 'Enviado por correo')} ${new Date(l.sent_at).toLocaleDateString()}` : `${L('Created', 'Creado')} ${new Date(l.created_at).toLocaleDateString()}`} · {(l.questions ?? []).length} {L('questions', 'preguntas')} · {n} {L('answered', 'respondidas')}{l.customer_name ? ` · ${l.customer_name}` : ''}</span>
                {l.status === 'pending' && (
                  <>
                    {canEdit && <button onClick={() => onSendLink(null, l)} className="inline-flex items-center gap-1 underline text-blue-700 dark:text-blue-300"><Send size={11} />{(l.recipients ?? []).length ? L(`Send again (${l.recipients.length} sent)`, `Reenviar (${l.recipients.length} enviados)`) : L('Send by e-mail', 'Enviar por correo')}</button>}
                    <button onClick={() => onCopyLink(l)} className="inline-flex items-center gap-1 underline text-gray-600">{copiedId === l.id ? <><Check size={11} />{L('Copied', 'Copiado')}</> : <><Copy size={11} />{L('Copy link', 'Copiar enlace')}</>}</button>
                    {canEdit && <button onClick={() => onRevokeLink(l)} className="inline-flex items-center gap-1 underline text-gray-500"><Ban size={11} />{L('Revoke', 'Revocar')}</button>}
                  </>
                )}
                <RecipientsLine recipients={l.recipients} sentAt={l.sent_at} L={L} lang={lang} />
              </div>
            );
          })}
        </div>
      )}
      {open && (
        <>
          {!list.length && !loading && (
            <p className="text-xs text-gray-400 italic">{L('The analysis looks for contradictions between the documents, ambiguous rules and missing information. Answered questions override the documents when generating; open ones become explicit assumptions in the spec.', 'El análisis busca contradicciones entre documentos, reglas ambiguas e información faltante. Las respuestas prevalecen sobre los documentos al generar; las preguntas abiertas quedan como supuestos explícitos en la spec.')}</p>
          )}
          <div className="space-y-2">
            {qAreaKeys(areas).filter(a => shown.some(q => areaOf(q) === a)).map(a => {
              const qsA = shown.filter(q => areaOf(q) === a); const dA = qsA.filter(isDone).length;
              const gOpen = isK(`area:${a}`) || qsA.some(q => q.id === answerFor || q.id === flash);
              return (
            <div key={a} className={`rounded-lg border ${groupCls(dA, qsA.length)}`}>
              <button type="button" onClick={() => tog(`area:${a}`)} className="w-full flex items-center gap-2 px-2.5 py-2 text-left">
                {gOpen ? <ChevronDown size={13} className="text-gray-400" /> : <ChevronRight size={13} className="text-gray-400" />}
                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${areaCls(a)}`}>{qAreaName(a, lang)}</span>
                <span className="text-[11px] text-gray-500 dark:text-white/50">{L(`${qsA.length} question(s)`, `${qsA.length} pregunta(s)`)}</span>
                <span className={`ml-auto text-[11px] font-semibold ${dA === qsA.length ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500 dark:text-white/50'}`}>{dA}/{qsA.length} {L('closed', 'cerradas')}</span>
              </button>
              {gOpen && <div className="px-2 pb-2 space-y-1.5">
            {qsA.map(q => (
              <div key={q.id} id={`q-${q.id}`} className={`p-2 rounded-lg border text-xs scroll-mt-24 transition-shadow ${q.status === 'discarded' ? 'bg-gray-50 border-gray-100 opacity-70' : 'border-gray-100'} ${flash === q.id ? 'ring-2 ring-violet-400 shadow-md' : ''}`}>
                <div className="space-y-1.5">
                    <div className={`flex flex-wrap items-center gap-1.5 ${qOpen(q) ? 'pb-1.5 border-b border-gray-100 dark:border-white/10' : ''}`}>
                      <button type="button" onClick={() => tog(`q:${q.id}`)} className="inline-flex items-center gap-1 font-mono font-semibold text-gray-500">
                        {qOpen(q) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{q.id}</button>
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${STATUS_CLS[q.status] ?? STATUS_CLS.open}`}>{statusTxt(q.status)}</span>
                      {canEdit && q.status === 'open'
                        ? <select value={q.kind} onChange={e => upd(q.id, { kind: e.target.value })} className="px-1 py-0.5 border border-gray-200 rounded bg-white text-[11px]">
                            {Q_KINDS.map(k => <option key={k} value={k}>{kindName(k, lang)}</option>)}
                          </select>
                        : <span className="text-[11px] text-gray-500">{kindName(q.kind, lang)}</span>}
                      {canEdit && q.status !== 'answered' && q.status !== 'discarded'
                        ? <select value={areaOf(q)} onChange={e => upd(q.id, { area: e.target.value })} title={L('Who has to answer it', 'Quién debe responderla')}
                            className={`px-1 py-0.5 border rounded text-[11px] font-semibold ${areaCls(areaOf(q))}`}>
                            {qAreaKeys(areas).map(a => <option key={a} value={a}>{qAreaName(a, lang)}</option>)}
                          </select>
                        : <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${areaCls(areaOf(q))}`}>{qAreaName(areaOf(q), lang)}</span>}
                      {q.affects?.length > 0 && <span className="text-[11px] text-gray-500">{L('Affects', 'Afecta')}: <QRefText text={q.affects.join(', ')} /></span>}
                  {canEdit && answerFor !== q.id && (
                    <span className="ml-auto flex flex-wrap items-center gap-1">
                      {(q.status === 'open' || q.status === 'acknowledged')
                        ? <>
                            <button onClick={() => startAnswer(q)} className="px-1.5 py-0.5 text-[10px] rounded border border-gray-200 text-gray-600 hover:bg-gray-50">{L('Answer', 'Responder')}</button>
                            {q.assumption?.trim() && <button onClick={() => startConfirm(q)} title={L('Use the assumption as the answer (records who confirmed it)', 'Usar el supuesto como respuesta (registra quién lo confirmó)')}
                              className="px-1.5 py-0.5 text-[10px] rounded border border-violet-200 text-violet-700 hover:bg-violet-50 whitespace-nowrap">{L('Confirm assumption', 'Confirmar supuesto')}</button>}
                          </>
                        : <button title={L('Reopen', 'Reabrir')} onClick={() => upd(q.id, { status: 'open', answer: null, reason: null })} className="p-1 text-gray-400 hover:text-blue-600"><Undo2 size={13} /></button>}
                    </span>
                  )}
                    </div>
                    {!qOpen(q) && <button type="button" onClick={() => tog(`q:${q.id}`)} className={`w-full text-left text-gray-500 dark:text-white/55 truncate ${q.status === 'discarded' ? 'line-through' : ''}`}>{preview(q.text) || L('(no text)', '(sin texto)')}</button>}
                    {qOpen(q) && (<>
                    {canEdit && q.status === 'open'
                      ? <>
                          <AutoTextarea value={q.text} onChange={e => upd(q.id, { text: e.target.value })} className="w-full px-2 py-1 border border-gray-200 rounded text-xs" />
                          {refsIn(q.text).length > 0 && <div className="text-[11px] text-gray-500">{L('References', 'Referencias')}: <QRefText text={refsIn(q.text).join(', ')} /></div>}
                        </>
                      : <div className={q.status === 'discarded' ? 'line-through' : ''}><QRefText text={q.text} /></div>}
                    {q.sources && <div className="text-[11px] text-gray-500">{L('Sources', 'Fuentes')}: <QRefText text={q.sources} /></div>}
                    {q.status !== 'answered' && (canEdit && q.status === 'open'
                      ? <label className="block text-[11px] text-gray-500">{L('Assumption if not answered', 'Supuesto si no se responde')}:
                          <AutoTextarea minRows={1} value={q.assumption ?? ''} onChange={e => upd(q.id, { assumption: e.target.value })} className="mt-0.5 w-full px-2 py-1 border border-gray-200 rounded text-xs" />
                        </label>
                      : q.assumption && <div className="text-[11px] text-gray-600">{L('Assumption', 'Supuesto')}: <QRefText text={q.assumption} /></div>)}
                    {q.status === 'answered' && (
                      <div className="text-[11px] text-emerald-800 bg-emerald-50 rounded px-2 py-1">
                        <span className="font-semibold">{L('Answer', 'Respuesta')}:</span> <QRefText text={q.answer} />
                        <span className="text-emerald-600"> — {q.via === 'sap' ? L('checked in the SAP system', 'verificada en el sistema SAP')
                          : q.via === 'customer' ? L('customer', 'cliente')
                          : q.via === 'assumption' ? `${L('assumption confirmed', 'supuesto confirmado')}${q.confirmedBy ? ` ${L('by', 'por')} ${q.confirmedBy}` : ''} · ${L('recorded by', 'registrado por')}`
                          : L('recorded by', 'registrada por')} {q.name ?? ''}{q.at ? `, ${new Date(q.at).toLocaleDateString()}` : ''}</span>
                      </div>
                    )}
                    {q.status === 'discarded' && q.reason && <div className="text-[11px] text-gray-500">{L('Discarded', 'Descartada')}: <QRefText text={q.reason} /></div>}
                    {q.verified?.evidence && (
                      <div className="text-[11px] text-slate-600 dark:text-white/60 bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 rounded px-2 py-1">
                        <Database size={11} className="inline mr-1 -mt-0.5" />
                        {q.verified.verdict === 'partial' ? <>{L('Answered by SAP', 'Respondido por SAP')}: <QRefText text={q.verified.answer} /> · </> : null}
                        {L('Evidence', 'Evidencia')}{q.verified.env ? ` (${q.verified.env})` : ''}: <QRefText text={q.verified.evidence} />
                        {q.originalText && <span className="block text-gray-400 mt-0.5">{L('Original question', 'Pregunta original')}: {q.originalText}</span>}
                      </div>
                    )}
                    {answerFor === q.id && (
                      <div className="space-y-1">
                        {confirmMode && <p className="text-[11px] text-violet-700">{L('The assumption becomes the answer: edit it if needed (e.g. the final technical name) and say who confirmed it.', 'El supuesto pasa a ser la respuesta: edítelo si hace falta (p. ej. el nombre técnico definitivo) e indique quién lo confirmó.')}</p>}
                        <AutoTextarea autoFocus value={answer} onChange={e => setAnswer(e.target.value)}
                          placeholder={L('Answer (where did it come from? e.g. email of 24/11 from the key user)', 'Respuesta (¿de dónde viene? p. ej. correo del 24/11 del usuario clave)')}
                          className="w-full px-2 py-1 border border-gray-200 rounded text-xs" />
                        {confirmMode && (
                          <input value={confirmedBy} onChange={e => setConfirmedBy(e.target.value)}
                            placeholder={L('Confirmed by (name / role, e.g. Rafael Rodriguez, project architect)', 'Confirmado por (nombre / rol, p. ej. Rafael Rodriguez, arquitecto del proyecto)')}
                            className="w-full px-2 py-1 border border-gray-200 rounded text-xs" />
                        )}
                        {confirmMode ? (
                          <div className="flex gap-1.5">
                            <button disabled={!answer.trim() || !confirmedBy.trim()} onClick={() => { upd(q.id, { status: 'answered', answer: answer.trim(), via: 'assumption', confirmedBy: confirmedBy.trim(), ...stamp() }); setAnswerFor(null); setConfirmMode(false); }}
                              className="px-2 py-1 rounded bg-violet-600 text-white disabled:opacity-40">{L('Confirm as answer', 'Confirmar como respuesta')}</button>
                            <button onClick={() => { setAnswerFor(null); setConfirmMode(false); }} className="px-2 py-1 rounded border border-gray-200">{L('Cancel', 'Cancelar')}</button>
                          </div>
                        ) : (
                        <div className="flex gap-1.5">
                          <button disabled={!answer.trim()} onClick={() => { upd(q.id, { status: 'answered', answer: answer.trim(), via: 'consultant', ...stamp() }); setAnswerFor(null); }}
                            className="px-2 py-1 rounded bg-emerald-600 text-white disabled:opacity-40">{L('Save answer', 'Guardar respuesta')}</button>
                          <button disabled={!answer.trim()} onClick={() => { upd(q.id, { status: 'discarded', reason: answer.trim(), ...stamp() }); setAnswerFor(null); }}
                            className="px-2 py-1 rounded border border-gray-200 disabled:opacity-40">{L('Discard (text = reason)', 'Descartar (texto = motivo)')}</button>
                          <button onClick={() => setAnswerFor(null)} className="px-2 py-1 rounded border border-gray-200">{L('Cancel', 'Cancelar')}</button>
                        </div>
                        )}
                      </div>
                    )}
                    </>)}
                </div>
              </div>
            ))}
              </div>}
            </div>
              );
            })}
          </div>
          {canEdit && (
            <button onClick={() => { const nid = nextId(); const na = areaFilter ?? 'functional'; setOpenK(o => new Set(o).add(`q:${nid}`).add(`area:${na}`)); onChange([...list, { id: nid, kind: 'ambiguity', area: na, text: '', sources: '', affects: [], assumption: '', status: 'open', manual: true, ...stamp() }]); }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50"><Plus size={13} />{L('Add question', 'Agregar pregunta')}</button>
          )}
        </>
      )}
    </div>
  );
}
