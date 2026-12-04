// Clean Core verification of the request (compiled context, between the requirements checklist and the
// questions for the customer): level, compliance with what the customer asked, components with their basis,
// alternatives, and the links sent to the customer (version, recipients, status, what they asked for).
// Two versions for the customer: full (service committed) and limited (evaluation only: the same result without
// how to build it). The view switch previews either one.
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Copy, ExternalLink, Loader2, Lock, Mail, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { CLEAN_CORE_LEVELS } from "../lib/specAnalysisPolicy.js";
import { CC_LEVEL_CLS_APP, cleanCoreReport } from "../lib/cleanCoreCheck.js";

export function RecipientsLine({ recipients, sentAt, L, lang }) {
  const list = (recipients ?? []).filter(r => r?.email && (r.sent_at || sentAt));
  if (!list.length) return null;
  const fmt = iso => { try { return new Date(iso).toLocaleString(lang === 'es' ? 'es' : 'en', { dateStyle: 'short', timeStyle: 'short' }); } catch { return ''; } };
  return (
    <span className="w-full text-[11px] text-gray-500">
      <Mail size={10} className="inline mr-1 -mt-0.5" />{L('Sent to', 'Enviado a')}: {list.map((r, i) => (
        <span key={r.email}>{i ? ', ' : ''}<span className="text-gray-700" title={r.email}>{r.name || r.email}</span>
          {r.sent_at ? <span className="text-gray-400"> ({fmt(r.sent_at)}{r.sends > 1 ? ` · ${r.sends}×` : ''})</span> : null}</span>
      ))}
    </span>
  );
}

export default function CleanCoreCheckPanel({ check, running, error, onRun, canEdit, links = [], onSend, onRevoke, sendCard, committed = true, isAdmin = false, L, lang }) {
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(null);
  const [view, setView] = useState('full');
  const es = lang === 'es';
  const lvName = l => CLEAN_CORE_LEVELS[l]?.[es ? 1 : 0] ?? '';
  const fmt = iso => { try { return new Date(iso).toLocaleString(es ? 'es' : 'en', { dateStyle: 'short', timeStyle: 'short' }); } catch { return iso; } };
  const badge = (l, big) => l ? <span className={`inline-flex items-center justify-center rounded-lg border font-bold ${big ? 'w-9 h-9 text-lg' : 'px-1.5 text-[11px]'} ${CC_LEVEL_CLS_APP[l] ?? ''}`}>{l}</span> : null;
  const limitedOk = !!cleanCoreReport(check, 'limited');
  const r = check ? (view === 'limited' ? cleanCoreReport(check, 'limited') : { ...check, version: 'full' }) : null;
  const complies = check?.complies === 'yes' ? { Icon: CheckCircle2, cls: 'text-emerald-600', t: L('Meets what the customer asked', 'Cumple lo solicitado por el cliente') }
    : check?.complies === 'no' ? { Icon: XCircle, cls: 'text-red-600', t: L('Does not meet what the customer asked', 'No cumple lo solicitado por el cliente') }
    : { Icon: AlertTriangle, cls: 'text-gray-500', t: L('The customer did not state a Clean Core requirement', 'El cliente no indicó un requisito Clean Core') };
  const active = links.filter(l => l.status !== 'revoked');
  const copy = async l => { try { await navigator.clipboard.writeText(`${window.location.origin}/clean-core/${l.token}`); } catch (_) {} setCopied(l.id); setTimeout(() => setCopied(null), 2500); };
  const verBadge = v => <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${v === 'limited' ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-700'}`}>{v === 'limited' ? L('limited', 'limitada') : L('full', 'completa')}</span>;
  const sendBtn = (version, primary) => (
    <button type="button" onClick={() => onSend(version)} disabled={version === 'limited' && !limitedOk}
      title={version === 'limited' && !limitedOk ? L('Verify again to get the customer version', 'Verifique de nuevo para obtener la versión para el cliente') : ''}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 ${primary ? 'text-white bg-[#4F6EF7] hover:bg-[#3d5bea]' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
      <Mail size={13} />{version === 'limited' ? L('Send limited version', 'Enviar versión limitada') : L('Send full version', 'Enviar versión completa')}
    </button>
  );

  return (
    <div id="clean-core-check" className="bg-white border border-gray-200 rounded-xl p-4 space-y-3 scroll-mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-2 flex-1 min-w-0 text-left">
          {open ? <ChevronDown size={15} className="text-gray-400" /> : <ChevronRight size={15} className="text-gray-400" />}
          <ShieldCheck size={16} className="text-emerald-600" />
          <span className="text-sm font-semibold text-gray-800 truncate">{L('Clean Core verification of the request', 'Verificación Clean Core de la solicitud')}</span>
          {check?.level && badge(check.level)}
          {check?.possible && <span className="text-[10px] text-amber-700">{L('possibly', 'posible')} {check.possible}</span>}
          {check?.at && <span className="text-[11px] text-gray-400 hidden sm:inline">{fmt(check.at)}{check.env ? ` · ${check.env}` : ''}{check.live ? '' : ` · ${L('without live SAP', 'sin SAP en vivo')}`}</span>}
        </button>
        {canEdit && (
          <button type="button" onClick={onRun} disabled={!!running} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#1A4B8C] hover:bg-blue-900 disabled:opacity-50">
            {running ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}{check ? L('Verify again', 'Verificar de nuevo') : L('Verify', 'Verificar')}
          </button>
        )}
        {check && onSend && (committed ? sendBtn('full', true) : <>{sendBtn('limited', true)}{isAdmin && sendBtn('full', false)}</>)}
      </div>
      {running && <p className="text-xs text-blue-600 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" />{running.step ?? L('Verifying…', 'Verificando…')}</p>}
      {error && <p className="text-xs text-red-500">{error}</p>}
      {check && onSend && !committed && (
        <p className="text-[11px] text-amber-700 flex items-start gap-1"><Lock size={11} className="mt-0.5 flex-shrink-0" />{L('Evaluation only: the customer receives the limited version (result, level and alternatives without how to build them; no ABAP / Basis questions).', 'Solo evaluación: el cliente recibe la versión limitada (resultado, nivel y alternativas sin cómo construirlas; sin preguntas ABAP / Basis).')}
          {!limitedOk && ` ${L('This verification has no customer version yet: verify again.', 'Esta verificación aún no tiene la versión para el cliente: verifique de nuevo.')}`}</p>
      )}
      {!check && !running && !error && (
        <p className="text-xs text-gray-400 italic">{L('Runs after the requirements checklist: what the customer asks about Clean Core, the A/B/C/D level of the solution in the SAP system, and the alternatives. The customer receives it in a short report to accept.',
          'Se ejecuta después del checklist: lo que el cliente pide sobre Clean Core, el nivel A/B/C/D de la solución en el sistema SAP y las alternativas. El cliente lo recibe en un pequeño informe que debe aceptar.')}</p>
      )}
      {sendCard}

      {open && check && (
        <div className="space-y-3">
          <div className="flex items-center gap-1 text-[11px]">
            <span className="text-gray-500 mr-1">{L('View', 'Vista')}:</span>
            {[['full', L('Full', 'Completa')], ['limited', L('Customer — limited', 'Cliente — limitada')]].map(([k, t]) => (
              <button key={k} type="button" disabled={k === 'limited' && !limitedOk} onClick={() => setView(k)}
                className={`rounded-full px-2 py-0.5 border disabled:opacity-40 ${view === k ? 'bg-gray-800 text-white border-gray-800' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{t}</button>
            ))}
          </div>
          {r && (<>
            <div className="flex items-start gap-3 rounded-xl border border-gray-100 bg-gray-50 p-3">
              {badge(r.level, true)}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-800">{L('Level', 'Nivel')} {r.level} — {lvName(r.level)}</p>
                <p className={`text-xs flex items-center gap-1 mt-0.5 ${complies.cls}`}><complies.Icon size={13} />{complies.t}{r.requested_level ? ` (${L('requested', 'solicitado')}: ${r.requested_level})` : ''}</p>
                {r.requested && <p className="text-xs text-gray-600 mt-1"><span className="font-semibold">{L('Request', 'Solicitud')}:</span> {r.requested}</p>}
                {r.summary && <p className="text-xs text-gray-700 mt-1 whitespace-pre-wrap">{r.summary}</p>}
                {r.conclusion && <p className="text-xs text-gray-800 mt-1 font-medium">{r.conclusion}</p>}
                {check.truncated && <p className="text-[11px] text-amber-600 mt-1">{L('The answer was cut off: raise the token limit and verify again.', 'La respuesta se cortó: suba el límite de tokens y verifique de nuevo.')}</p>}
              </div>
            </div>

            {r.components?.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1">{view === 'limited' ? L('What was evaluated', 'Aspectos evaluados') : L('Components and justification', 'Componentes y justificación')}</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <tbody>
                      {r.components.map((c, i) => (
                        <tr key={i} className="border-t border-gray-100 align-top">
                          <td className="py-1.5 pr-2 whitespace-nowrap">{badge(c.level)}{!c.certain && <span className="ml-1 text-[10px] text-amber-600" title={L('Inferred, not confirmed in the system', 'Inferido, no confirmado en el sistema')}>?</span>}</td>
                          <td className={`py-1.5 pr-2 text-gray-800 break-all ${view === 'limited' ? '' : 'font-mono'}`}>{c.name}{c.action ? <span className="ml-1 font-sans text-[10px] text-gray-400">{c.action}</span> : null}</td>
                          <td className="py-1.5 text-gray-600">{c.basis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {r.alternatives?.length > 0 && (
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1">{L('Alternatives', 'Alternativas')}</p>
                <div className="grid sm:grid-cols-2 gap-2">
                  {r.alternatives.map(a => (
                    <div key={a.id} className="rounded-lg border border-gray-100 p-2">
                      <p className="text-xs font-semibold text-gray-800 flex items-center gap-1.5">{badge(a.level)}<span className="font-mono text-[10px] text-gray-400">{a.id}</span>{a.title}</p>
                      {a.description && <p className="text-[11px] text-gray-600 mt-1">{a.description}</p>}
                      {a.pros && <p className="text-[11px] text-emerald-700 mt-0.5">+ {a.pros}</p>}
                      {a.cons && <p className="text-[11px] text-red-600 mt-0.5">− {a.cons}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>)}

          {active.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1">{L('Links for the customer', 'Enlaces para el cliente')}</p>
              <div className="space-y-1">
                {active.map(l => (
                  <div key={l.id} className="flex flex-wrap items-center gap-2 text-xs rounded-lg border border-gray-100 px-2 py-1.5">
                    {badge(l.report?.level)}{verBadge(l.report?.version ?? 'full')}
                    <span className="text-gray-500">{fmt(l.sent_at || l.created_at)}</span>
                    {l.status === 'accepted'
                      ? <span className="text-emerald-700 font-semibold flex items-center gap-1"><CheckCircle2 size={12} />{L('Accepted by', 'Aceptado por')} {l.customer_name} · {fmt(l.decided_at)}</span>
                      : <span className="text-amber-700">{l.sent_at ? L('Waiting for acceptance', 'Esperando aceptación') : L('Created, not e-mailed', 'Creado, sin enviar por correo')}</span>}
                    {l.status === 'accepted' && l.want_estimates && <span className="rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 text-[10px] font-semibold">
                      {l.report?.version === 'limited' ? L('Asks for a proposal', 'Pide una propuesta') : `${L('Wants the estimate of', 'Pide estimar')}: ${(l.estimate_alternatives ?? []).join(', ') || L('the alternatives', 'las alternativas')}`}</span>}
                    {l.status === 'accepted' && l.questions_link_id && <span className="text-[10px] text-blue-700">{L('Questions opened for the customer', 'Preguntas abiertas al cliente')}</span>}
                    <span className="ml-auto flex items-center gap-2">
                      <a href={`/clean-core/${l.token}`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><ExternalLink size={11} />{L('Open', 'Abrir')}</a>
                      <button type="button" onClick={() => copy(l)} className="text-blue-600 hover:underline inline-flex items-center gap-0.5"><Copy size={11} />{copied === l.id ? L('Copied', 'Copiado') : L('Copy link', 'Copiar enlace')}</button>
                      {l.status === 'pending' && onRevoke && <button type="button" onClick={() => onRevoke(l)} className="text-red-500 hover:underline">{L('Revoke', 'Revocar')}</button>}
                    </span>
                    <RecipientsLine recipients={l.recipients} sentAt={l.sent_at} L={L} lang={lang} />
                    {l.customer_comment && <span className="w-full text-[11px] text-gray-600">“{l.customer_comment}”</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
