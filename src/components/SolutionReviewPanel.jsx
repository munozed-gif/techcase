// Result of the SAP review of the solution (lib/solutionReview.js), shown under the coverage of Specs A / C.
import { useState } from "react";
import { Server, Loader2, AlertTriangle, ChevronDown, ChevronRight, X, Wrench } from "lucide-react";
import { AREAS } from "../lib/solutionReview.js";
import { CLEAN_CORE_LEVELS } from "../lib/specAnalysisPolicy.js";

const SEV_CLS = {
  critical: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-800',
  medium: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800',
  minor: 'bg-gray-50 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700',
};
const LEVEL_CLS = { A: 'bg-green-600', B: 'bg-blue-600', C: 'bg-amber-500', D: 'bg-red-600' };

export default function SolutionReviewPanel({ review, running, current, specLabel, canRun, onRun, onDismiss, onFix, fixing, L }) {
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState('');
  const [showCc, setShowCc] = useState(false);
  const progress = running && typeof running === 'object' ? running : null;
  const live = (review?.findings ?? []).filter(f => !f.dismissed);
  const n = s => live.filter(f => f.severity === s).length;
  const sev = { critical: L('critical', 'crítico'), medium: L('medium', 'medio'), minor: L('minor', 'menor') };
  const level = review?.clean_core?.level;
  return (
    <div className="mb-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 text-xs font-semibold text-gray-800 dark:text-gray-100">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<Server size={13} className="text-violet-600" />
          {L('Solution review in SAP', 'Revisión de la solución en SAP')} · {specLabel}
        </button>
        {level && <span title={(CLEAN_CORE_LEVELS[level] ?? [])[L(0, 1)]} className={`text-[10px] font-bold text-white rounded px-1.5 py-0.5 ${LEVEL_CLS[level] ?? 'bg-gray-500'}`}>Clean Core {level}</span>}
        {review?.clean_core?.possible && <span title={L('An uncertain component (an inference, not a query result) would put the solution at this level: confirm it with the ATC Clean Core check.', 'Un componente incierto (inferido, no leído del sistema) llevaría la solución a este nivel: confírmelo con el ATC Clean Core.')} className="text-[10px] font-semibold text-amber-700 border border-amber-300 rounded px-1.5 py-0.5">{L('possible', 'posible')} {review.clean_core.possible} {L('to confirm', 'por confirmar')}</span>}
        {review?.at && !review.error && !review.skipped && (
          <span className="text-[11px] text-gray-500">
            {n('critical') ? <b className="text-red-600">{n('critical')} {sev.critical}</b> : null}{n('critical') ? ' · ' : ''}{n('medium')} {sev.medium} · {n('minor')} {sev.minor}
            {!current && <span className="ml-1 text-amber-600">({L('older version of the spec', 'versión anterior de la spec')})</span>}
          </span>
        )}
        {review?.skipped && <span className="text-[11px] text-amber-600">{L('Not run: ', 'No ejecutada: ')}{review.skipped}</span>}
        {review?.error && <span className="text-[11px] text-red-600">{review.error}</span>}
        {review?.lastError && !running && <span className="text-[11px] text-red-600" title={review.lastErrorAt}>{L('The last run failed (the previous review is kept): ', 'La última ejecución falló (se conserva la revisión anterior): ')}{review.lastError}</span>}
        {review?.truncated && <span className="text-[11px] text-amber-600">{L('answer cut off: the last finding may be missing', 'respuesta cortada: puede faltar el último hallazgo')}</span>}
        {canRun && (
          <button onClick={onRun} disabled={!!running} className="ml-auto flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border border-violet-200 text-violet-700 hover:bg-violet-50 disabled:opacity-50 dark:border-violet-800 dark:text-violet-300">
            {running ? <Loader2 size={11} className="animate-spin" /> : <Server size={11} />}
            {running ? (progress?.step ?? L('Reviewing…', 'Revisando…')) : review?.at ? L('Review again', 'Revisar de nuevo') : L('Review in SAP', 'Revisar en SAP')}
          </button>
        )}
      </div>
      {open && (
        <div className="px-3 pb-3 space-y-2 text-xs">
          {!review?.at && !running && <p className="text-gray-500">{L('Reads, read-only, the code the solution reuses (including private methods), checks that every object exists, the configuration and data the tests need, the impact of what it changes and the Clean Core level of each component.', 'Lee en el sistema (solo lectura) el código que la solución reutiliza (incluidos los métodos privados), comprueba que cada objeto exista, la configuración y los datos que necesitan las pruebas, el impacto de lo que modifica y el nivel Clean Core de cada componente.')}</p>}
          {review?.env && <p className="text-[11px] text-gray-500">{L('Objects and configuration checked in', 'Objetos y configuración revisados en')} <b>{review.env}</b>{review.client ? ` (${L('client', 'mandante')} ${review.client})` : ''}{review.testEnv ? <> · {L('test data in', 'datos de prueba en')} <b>{review.testEnv}</b></> : ''}</p>}
          {review?.summary && <p className="text-gray-700 dark:text-gray-200 whitespace-pre-wrap">{review.summary}</p>}
          {review?.clean_core?.components?.length > 0 && (
            <div>
              <button onClick={() => setShowCc(s => !s)} className="text-violet-700 dark:text-violet-300 flex items-center gap-1">{showCc ? <ChevronDown size={11} /> : <ChevronRight size={11} />}{L('Clean Core by component', 'Clean Core por componente')} ({review.clean_core.components.length})</button>
              {showCc && (
                <table className="mt-1 w-full text-[11px]">
                  <tbody>
                    {review.clean_core.components.map((c, i) => (
                      <tr key={i} className="border-t border-gray-100 dark:border-gray-800 align-top">
                        <td className="py-1 pr-2 font-mono">{c.name}</td>
                        <td className="py-1 pr-2"><span className={`text-white font-bold rounded px-1 ${LEVEL_CLS[c.level] ?? 'bg-gray-400'}`}>{c.level ?? '?'}</span>{!c.certain && <span className="ml-1 text-amber-600">{L('uncertain', 'incierto')}</span>}</td>
                        <td className="py-1 text-gray-600 dark:text-gray-300">{c.basis}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          {live.map(f => (
            <div key={f.id} className={`rounded-lg border p-2 ${SEV_CLS[f.severity]}`}>
              <div className="flex items-start gap-1.5">
                {f.severity === 'critical' && <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className="font-semibold">{f.id} · {(AREAS[f.area] ?? [f.area, f.area])[L(0, 1)]}{f.object ? ` · ${f.object}` : ''}</div>
                  {f.spec_says && <div><span className="opacity-70">{L('Spec says', 'La spec dice')}:</span> {f.spec_says}</div>}
                  <div><span className="opacity-70">{L('System shows', 'El sistema muestra')}:</span> {f.system_shows}</div>
                  {f.evidence && <div className="font-mono text-[10px] opacity-80 break-words">{f.evidence}</div>}
                  {f.fix && <div><span className="opacity-70">{L('Fix', 'Corrección')}:</span> {f.fix}</div>}
                </div>
                {onDismiss && <button onClick={() => onDismiss(f.id)} title={L('Not applicable (removed from the fixes)', 'No aplica (se quita de las correcciones)')} className="opacity-60 hover:opacity-100"><X size={12} /></button>}
              </div>
            </div>
          ))}
          {review?.at && live.length > 0 && !onFix && <p className="text-[11px] text-gray-500">{L('"Fix gaps" includes these findings when it rewrites the spec.', '«Corregir brechas» incluye estos hallazgos al reescribir la spec.')}</p>}
          {review?.at && !review.error && onFix && (live.length > 0 || extra.trim()) && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-900/10 p-2 space-y-1.5">
              <p className="text-[11px] text-gray-600 dark:text-gray-300">{L('Rewrites the spec with these findings (the ones not dismissed), the open coverage gaps and the instructions below; then the coverage and this review run again.', 'Reescribe la spec con estos hallazgos (los no descartados), las brechas abiertas de cobertura y las instrucciones de abajo; luego se vuelven a ejecutar la cobertura y esta revisión.')}</p>
              <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={3} placeholder={L('Additional instructions (optional): e.g. findings of an external review, customer decisions…', 'Instrucciones adicionales (opcional): p. ej. hallazgos de un informe externo, decisiones del cliente…')}
                className="w-full text-[11px] rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 p-1.5" />
              <button onClick={() => onFix(extra)} disabled={!!fixing || !!running} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1A4B8C] text-white text-[11px] font-semibold hover:bg-blue-900 disabled:opacity-50">
                {fixing ? <Loader2 size={11} className="animate-spin" /> : <Wrench size={11} />}{fixing ? L('Fixing the spec…', 'Corrigiendo la spec…') : L('Fix the spec with these findings', 'Corregir la spec con estos hallazgos')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
