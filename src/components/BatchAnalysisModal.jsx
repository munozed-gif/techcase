// Project → Cases → "Analyze cases": queue "Run all analysis" for several cases at once. The analysis runner
// (ops/analysis-runner) runs each one with the same code as the case screen and reports the result here.
// Analyzing a case from its own Specification tab keeps working as before.
import { useEffect, useMemo, useState } from "react";
import { X, Play, RefreshCw, CheckCircle2, XCircle, Clock, Loader2, Ban, Cpu } from "lucide-react";
import { useT } from "../i18n/index.jsx";
import { enqueueAnalysis, cancelAnalysisJobs, latestAnalysisJobs, analysisRunnerStatus } from "../lib/analysisAutorun.js";

const CLOSED = new Set(['completed', 'closed', 'cancelled']);

export default function BatchAnalysisModal({ cases, onClose, onOpenCase, isAdmin = false }) {
  const { lang } = useT();
  const L = (en, es) => (lang === 'es' ? es : en);
  const list = useMemo(() => (cases ?? []).filter(c => !CLOSED.has(c.status)).sort((a, b) => String(a.title).localeCompare(String(b.title))), [cases]);
  const [jobs, setJobs] = useState({});
  const [runner, setRunner] = useState(null);
  const [sel, setSel] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [reopenSpec, setReopenSpec] = useState(false);   // admins: reopen approved specs (new version) before the analysis
  const [genSpecs, setGenSpecs] = useState(false);       // admins: generate the specs (estimate) after the analysis

  async function refresh() {
    try {
      const [j, r] = await Promise.all([latestAnalysisJobs(list.map(c => c.id)), analysisRunnerStatus()]);
      setJobs(j); setRunner(r);
    } catch (e) { setMsg({ error: true, text: e.message }); }
  }
  useEffect(() => { refresh(); const t = setInterval(refresh, 10000); return () => clearInterval(t); }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = id => ['queued', 'running'].includes(jobs[id]?.status);
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const selectable = list.filter(c => !active(c.id));
  const allOn = selectable.length > 0 && selectable.every(c => sel.has(c.id));

  async function run() {
    const ids = [...sel].filter(id => !active(id));
    if (!ids.length) return;
    setBusy(true); setMsg(null);
    try {
      const created = await enqueueAnalysis(ids, { reopen_spec: isAdmin && reopenSpec, generate_specs: isAdmin && genSpecs });
      setMsg({ text: L(`${created.length} case(s) queued.`, `${created.length} caso(s) en cola.`) });
      setSel(new Set());
      await refresh();
    } catch (e) { setMsg({ error: true, text: e.message }); }
    setBusy(false);
  }
  async function cancelQueued() {
    const ids = Object.values(jobs).filter(j => j.status === 'queued').map(j => j.id);
    if (!ids.length) return;
    setBusy(true);
    try { const n = await cancelAnalysisJobs(ids); setMsg({ text: L(`${n} queued job(s) cancelled.`, `${n} trabajo(s) en cola cancelados.`) }); await refresh(); }
    catch (e) { setMsg({ error: true, text: e.message }); }
    setBusy(false);
  }

  const fmt = iso => { try { return new Date(iso).toLocaleString(lang === 'es' ? 'es' : 'en', { dateStyle: 'short', timeStyle: 'short' }); } catch { return ''; } };
  const STEP = { start: L('starting', 'iniciando'), summary: L('analysis summary', 'resumen del análisis'), coverage: L('standard coverage', 'verificación del estándar'),
    validation: L('proposal validation', 'validación de la propuesta'), requirements: L('requirements checklist', 'checklist de requerimientos'),
    clean_core: 'Clean Core', questions: L('questions', 'preguntas'), reopen_spec: L('reopen the approved spec', 'reabrir la spec aprobada'), specs: L('spec generation', 'generación de specs'), recalc_hours: L('hours recalculation', 'recálculo de horas'), analysis_current: L('analysis', 'análisis'), error: L('error', 'error'), busy: L('already running', 'ya en ejecución') };
  function badge(j) {
    if (!j) return <span className="text-[11px] text-gray-400">{L('Not queued', 'Sin ejecutar')}</span>;
    const map = {
      queued: [Clock, 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-900/20 dark:border-amber-800', L('Queued', 'En cola')],
      running: [Loader2, 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-300 dark:bg-blue-900/20 dark:border-blue-800', L('Running', 'Analizando')],
      done: [CheckCircle2, 'text-green-700 bg-green-50 border-green-200 dark:text-green-300 dark:bg-green-900/20 dark:border-green-800', L('Done', 'Completado')],
      failed: [XCircle, 'text-red-700 bg-red-50 border-red-200 dark:text-red-300 dark:bg-red-900/20 dark:border-red-800', L('Stopped', 'Detenido')],
      cancelled: [Ban, 'text-gray-600 bg-gray-50 border-gray-200 dark:text-gray-300 dark:bg-gray-800 dark:border-gray-700', L('Cancelled', 'Cancelado')],
    };
    const [Icon, cls, label] = map[j.status] ?? map.cancelled;
    return <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${cls}`}>
      <Icon size={11} className={j.status === 'running' ? 'animate-spin' : ''} />{label}</span>;
  }
  function detail(j) {
    if (!j) return null;
    if (j.status === 'failed') return `${j.stopped_at_step ? `${L('Step', 'Paso')}: ${STEP[j.stopped_at_step] ?? j.stopped_at_step}. ` : ''}${j.error ?? ''}`;
    if (j.status === 'done') {
      const d = j.detail ?? {};
      const h = d.specs?.hours;
      return [fmt(j.finished_at), h ? L(`estimate ${h.standard} h (Arena ${h.arena} h)`, `estimación ${h.standard} h (Arena ${h.arena} h)`) : null, d.requirements != null ? L(`${d.requirements} requirements`, `${d.requirements} requerimientos`) : null,
        d.questions != null ? L(`${d.questions} questions`, `${d.questions} preguntas`) : null].filter(Boolean).join(' · ');
    }
    if (j.status === 'running') return `${L('Started', 'Iniciado')} ${fmt(j.started_at)}${j.attempts > 1 ? ` · ${L('attempt', 'intento')} ${j.attempts}` : ''}`;
    if (j.status === 'queued') return `${L('Queued', 'En cola')} ${fmt(j.created_at)}`;
    return fmt(j.finished_at || j.created_at);
  }
  const queuedCount = Object.values(jobs).filter(j => j.status === 'queued').length;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-gray-100 dark:border-gray-800">
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">{L('Analyze cases', 'Analizar casos')}</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{L(
              'Queues "Run all analysis" (compiled context, live SAP check, requirements, Clean Core and customer questions) for the selected cases. The analysis runner runs them one after another with the same steps as the Specification tab; you can close this window.',
              'Pone en cola "Ejecutar todo el análisis" (contexto compilado, verificación SAP en vivo, requerimientos, Clean Core y preguntas para el cliente) de los casos seleccionados. El ejecutor de análisis los corre uno tras otro con los mismos pasos de la pestaña Especificación; puede cerrar esta ventana.')}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>

        <div className={`mx-5 mt-3 flex items-center gap-2 text-xs rounded-xl px-3 py-2 border ${runner?.online ? 'bg-green-50 border-green-200 text-green-800 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300' : 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300'}`}>
          <Cpu size={13} />
          {runner?.online
            ? L(`Analysis runner online (${runner.runner}, seen ${fmt(runner.last_seen)}).`, `Ejecutor de análisis en línea (${runner.runner}, visto ${fmt(runner.last_seen)}).`)
            : L('The analysis runner is not online: the cases stay queued until it starts. You can still analyze a case from its Specification tab.',
                'El ejecutor de análisis no está en línea: los casos quedan en cola hasta que arranque. Puede analizar un caso desde su pestaña Especificación.')}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {list.length === 0 ? <p className="text-sm text-gray-500">{L('No open cases in this project.', 'No hay casos abiertos en este proyecto.')}</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-gray-400">
                <th className="py-1.5 w-8"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(selectable.map(c => c.id)))} /></th>
                <th className="py-1.5">{L('Case', 'Caso')}</th>
                <th className="py-1.5 w-28">{L('Analysis', 'Análisis')}</th>
              </tr></thead>
              <tbody>
                {list.map(c => {
                  const j = jobs[c.id];
                  return (
                    <tr key={c.id} className="border-t border-gray-100 dark:border-gray-800 align-top">
                      <td className="py-2"><input type="checkbox" disabled={active(c.id)} checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></td>
                      <td className="py-2 pr-3">
                        {onOpenCase
                          ? <button onClick={() => onOpenCase(c.id)} className="text-left font-medium text-gray-800 dark:text-gray-200 hover:underline">{c.title}</button>
                          : <span className="font-medium text-gray-800 dark:text-gray-200">{c.title}</span>}
                        {detail(j) && <div className={`text-[11px] mt-0.5 ${j?.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>{detail(j)}</div>}
                      </td>
                      <td className="py-2">{badge(j)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {msg && <div className={`mx-5 mb-2 text-xs rounded-lg px-3 py-2 ${msg.error ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300' : 'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-300'}`}>{msg.text}</div>}
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-t border-gray-100 dark:border-gray-800">
          <div className="flex flex-wrap items-center gap-3">
            {isAdmin && (
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300 cursor-pointer"
                title={L('For cases whose spec is already approved: the approved version is saved in Documents, the spec goes back to draft (it must be approved again) and the analysis is run. The case stage does not change.',
                  'Para casos con la spec ya aprobada: la versión aprobada se guarda en Documentos, la spec vuelve a borrador (deberá aprobarse de nuevo) y se ejecuta el análisis. La etapa del caso no cambia.')}>
                <input type="checkbox" checked={reopenSpec} onChange={e => setReopenSpec(e.target.checked)} />
                {L('Reopen approved specs (new version)', 'Reabrir specs aprobadas (nueva versión)')}
              </label>
            )}
            {isAdmin && (
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-300 cursor-pointer"
                title={L('After the analysis (run only if it is not current), generate the specs with the default profile — open customer questions are generated on their assumptions, recorded — so each case gets its hour estimate for a proposal. Works on evaluation-only cases (admin override, recorded).',
                  'Después del análisis (solo se ejecuta si no está al día), genera las specs con el perfil por defecto — las preguntas abiertas se generan con su supuesto, queda registrado — para que cada caso tenga su estimación de horas para una propuesta. Funciona en casos solo evaluación (excepción de administrador, registrada).')}>
                <input type="checkbox" checked={genSpecs} onChange={e => setGenSpecs(e.target.checked)} />
                {L('Generate specs and estimate (on assumptions)', 'Generar specs y estimación (con supuestos)')}
              </label>
            )}
            <button onClick={refresh} className="text-xs text-gray-500 hover:text-gray-700 inline-flex items-center gap-1"><RefreshCw size={12} />{L('Refresh', 'Actualizar')}</button>
            {queuedCount > 0 && <button onClick={cancelQueued} disabled={busy} className="text-xs text-red-600 hover:text-red-700 inline-flex items-center gap-1"><Ban size={12} />{L(`Cancel queued (${queuedCount})`, `Cancelar en cola (${queuedCount})`)}</button>}
          </div>
          <button onClick={run} disabled={busy || sel.size === 0}
            className="inline-flex items-center gap-1.5 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold rounded-xl px-4 py-2">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {L(`Analyze selected (${sel.size})`, `Analizar seleccionados (${sel.size})`)}
          </button>
        </div>
      </div>
    </div>
  );
}
